import streamDeck, { SingletonAction } from '@elgato/streamdeck';
import { createDeckNavigation } from './deckNavigation.mjs';
import {
  defaultStudioPort,
  loadThumbnailImage,
  runTransport,
  watchTransitionTargets,
} from './playout.mjs';

const pendingPorts = new Set();
const decks = new Map();
const targetStreams = new Map();
let globalSettings;
let settingsWrite = Promise.resolve();

function warn(error) {
  streamDeck.logger.warn(error instanceof Error ? error.message : String(error));
}

function validPort(port) {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function readGlobalSettings() {
  return (globalSettings ??= streamDeck.settings.getGlobalSettings());
}

function browserPort(settings, deviceId) {
  const ports = settings?.browserPorts;
  return ports && Object.hasOwn(ports, deviceId) && validPort(ports[deviceId])
    ? ports[deviceId]
    : defaultStudioPort;
}

function saveBrowserPort(deviceId, port) {
  const write = settingsWrite.then(async () => {
    const settings = await readGlobalSettings();
    const next = { ...settings, browserPorts: { ...settings.browserPorts, [deviceId]: port } };
    await streamDeck.settings.setGlobalSettings(next);
    globalSettings = Promise.resolve(next);
    decks.get(deviceId)?.connect(port);
  });
  settingsWrite = write.catch(() => {});
  return write;
}

async function sendCue(action, transport, port, settings) {
  if (pendingPorts.has(port)) {
    warn('A previous cue is awaiting Studio confirmation.');
    await action.showAlert();
    return;
  }
  pendingPorts.add(port);
  try {
    await runTransport(transport, port, settings);
    await action.showOk();
  } catch (error) {
    warn(error);
    await action.showAlert();
  } finally {
    pendingPorts.delete(port);
  }
}

function subscribeToTargets(port, update) {
  let stream = targetStreams.get(port);
  if (!stream) {
    const controller = new AbortController();
    const listeners = new Set();
    stream = { controller, listeners, latest: { status: 'loading' } };
    const active = stream;
    const publish = (value) => {
      active.latest = value;
      for (const listener of listeners) listener(value);
    };
    targetStreams.set(port, active);
    void watchTransitionTargets(port, publish, controller.signal).catch((error) => {
      warn(error);
      publish({ status: 'offline' });
    });
  }
  stream.listeners.add(update);
  update(stream.latest);
  return () => {
    stream.listeners.delete(update);
    if (stream.listeners.size === 0) {
      stream.controller.abort();
      targetStreams.delete(port);
    }
  };
}

class TransportKey extends SingletonAction {
  constructor(action) {
    super();
    this.manifestId = `com.zerodensity.ograf-studio.${action}`;
    this.transport = action;
  }

  async onKeyDown(event) {
    const settings = event.payload.settings;
    await sendCue(event.action, this.transport, settings?.port ?? defaultStudioPort);
  }
}

const waitingTitles = {
  loading: 'Loading\nStudio',
  offline: 'Studio\nOffline',
  unavailable: 'Open a\nTemplate Set',
};

const maxCachedThumbnails = 32;

class DeckBrowser {
  keys = new Map();
  navigation = createDeckNavigation();

  constructor(deviceId) {
    this.deviceId = deviceId;
    this.status = 'loading';
  }

  add(action, kind) {
    this.keys.set(action.id, { action, kind, thumbnailUrl: null });
    this.render();
  }

  remove(id) {
    if (!this.keys.delete(id)) return;
    if (this.keys.size > 0) this.render();
    else {
      this.unsubscribe?.();
      this.setThumbnailPublication(undefined);
      decks.delete(this.deviceId);
    }
  }

  connect(port) {
    if (this.port === port || decks.get(this.deviceId) !== this) return;
    this.unsubscribe?.();
    this.port = port;
    this.navigation.setTargets(null);
    this.unsubscribe = subscribeToTargets(port, (update) => {
      this.status = update.status;
      const targets = update.status === 'ready' ? update.targets : null;
      this.navigation.setTargets(targets);
      this.setThumbnailPublication(targets?.manifestUrl);
      this.render();
    });
  }

  choiceKeys() {
    return [...this.keys.values()]
      .filter(({ kind }) => kind === 'browse-choice')
      .sort(
        ({ action: a }, { action: b }) =>
          a.coordinates.row - b.coordinates.row || a.coordinates.column - b.coordinates.column,
      );
  }

  setThumbnailPublication(manifestUrl) {
    if (this.thumbnails?.manifestUrl === manifestUrl) return;
    this.thumbnails?.controller.abort();
    this.thumbnails = manifestUrl
      ? { manifestUrl, controller: new AbortController(), entries: new Map() }
      : undefined;
  }

  renderThumbnail(key, url) {
    if (key.thumbnailUrl === url) return;
    key.thumbnailUrl = url;
    key.thumbnailRequest = undefined;

    const publication = this.thumbnails;
    let entry = url && publication?.entries.get(url);
    if (entry?.image) {
      void key.action.setImage(entry.image).catch(warn);
      return;
    }
    void key.action.setImage(undefined).catch(warn);
    if (!url || !publication) return;

    if (!entry) {
      entry = {};
      const cached = entry;
      entry.obtaining = loadThumbnailImage(
        publication.manifestUrl,
        url,
        publication.controller.signal,
      )
        .then((image) => {
          cached.image = image;
          return image;
        })
        .catch((error) => {
          if (publication.entries.get(url) === cached) publication.entries.delete(url);
          if (!publication.controller.signal.aborted) warn(error);
        });
      if (publication.entries.size >= maxCachedThumbnails) {
        publication.entries.delete(publication.entries.keys().next().value);
      }
      publication.entries.set(url, entry);
    }
    const request = {};
    key.thumbnailRequest = request;
    void entry.obtaining.then((image) => {
      if (
        !image ||
        this.thumbnails !== publication ||
        this.keys.get(key.action.id) !== key ||
        key.thumbnailRequest !== request
      )
        return;
      void key.action.setImage(image).catch(warn);
    });
  }

  render() {
    const choices = this.choiceKeys();
    const view = this.navigation.getView(choices.length);
    const choiceViews = new Map(
      choices.map(({ action }, index) => [
        action.id,
        view.choices[index] ?? { title: index === 0 ? (waitingTitles[this.status] ?? '') : '' },
      ]),
    );
    const controls = {
      'browse-page': view.pageTitle,
      'browse-back': view.backTitle,
      'take-template': view.takeTitle,
      'take-lane-out': view.outTitle,
    };
    for (const key of this.keys.values()) {
      const choice = choiceViews.get(key.action.id);
      const title = choice?.title ?? controls[key.kind];
      if (key.title !== title) {
        key.title = title;
        void key.action.setTitle(title).catch(warn);
      }
      if (key.kind === 'take-template') this.renderThumbnail(key, view.takeThumbnailUrl);
      if (key.kind === 'take-lane-out') this.renderThumbnail(key, view.outThumbnailUrl);
      if (key.kind === 'browse-choice') this.renderThumbnail(key, choice?.thumbnailUrl);
    }
  }

  async press(action) {
    const key = this.keys.get(action.id);
    if (!key) return;
    const choices = this.choiceKeys();
    switch (key.kind) {
      case 'browse-choice':
        this.navigation.choose(choices.indexOf(key), choices.length);
        break;
      case 'browse-page':
        this.navigation.nextPage(choices.length);
        break;
      case 'browse-back':
        this.navigation.back();
        break;
      default: {
        const target = this.navigation.targetFor(key.kind);
        if (target) await sendCue(action, key.kind, this.port, target);
        else await action.showAlert();
        return;
      }
    }
    this.render();
  }
}

class BrowserKey extends SingletonAction {
  constructor(kind) {
    super();
    this.manifestId = `com.zerodensity.ograf-studio.${kind}`;
    this.kind = kind;
  }

  onWillAppear({ action }) {
    if (!action.isKey() || !action.coordinates) return;
    const deviceId = action.device.id;
    let deck = decks.get(deviceId);
    if (!deck) {
      const browser = new DeckBrowser(deviceId);
      decks.set(deviceId, browser);
      deck = browser;
      void readGlobalSettings()
        .then((settings) => browser.connect(browserPort(settings, deviceId)))
        .catch(warn);
    }
    deck.add(action, this.kind);
  }

  onWillDisappear({ action }) {
    for (const deck of decks.values()) deck.remove(action.id);
  }

  async onKeyDown({ action }) {
    await decks.get(action.device.id)?.press(action);
  }

  async onSendToPlugin({ action, payload }) {
    const { type, port } = payload ?? {};
    if (type !== 'get-browser-port' && type !== 'set-browser-port') return;
    if (streamDeck.ui.action?.id !== action.id) return;
    const deviceId = action.device.id;
    try {
      if (type === 'set-browser-port' && validPort(port)) await saveBrowserPort(deviceId, port);
      const current = browserPort(await readGlobalSettings(), deviceId);
      if (streamDeck.ui.action?.id === action.id)
        await streamDeck.ui.sendToPropertyInspector({ type: 'browser-port', port: current });
    } catch (error) {
      warn(error);
      if (streamDeck.ui.action?.id === action.id)
        await streamDeck.ui.sendToPropertyInspector({
          type: 'browser-port',
          port: decks.get(deviceId)?.port ?? defaultStudioPort,
          error: 'Could not load or save the Studio port.',
        });
    }
  }
}

for (const action of ['next', 'previous', 'out']) {
  streamDeck.actions.registerAction(new TransportKey(action));
}
for (const action of [
  'browse-choice',
  'browse-page',
  'browse-back',
  'take-template',
  'take-lane-out',
]) {
  streamDeck.actions.registerAction(new BrowserKey(action));
}
// Stream Deck versions before 7.1 require legacy settings events.
streamDeck.settings.useLegacySettingsBehavior = true;
streamDeck.connect();
