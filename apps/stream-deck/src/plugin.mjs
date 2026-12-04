import streamDeck, { SingletonAction } from '@elgato/streamdeck';
import { defaultStudioPort, loadTransitionTargets, runTransport } from './playout.mjs';

const pendingPorts = new Set();
const transitionActions = new Set(['take-template', 'take-lane-out']);

class TransportKey extends SingletonAction {
  constructor(action) {
    super();
    this.manifestId = `com.zerodensity.ograf-studio.${action}`;
    this.transport = action;
  }

  async onKeyDown(event) {
    const settings = event.payload.settings;
    const port = settings.port ?? defaultStudioPort;
    if (pendingPorts.has(port)) {
      streamDeck.logger.warn('A previous cue is awaiting Studio confirmation.');
      await event.action.showAlert();
      return;
    }
    pendingPorts.add(port);
    try {
      await runTransport(this.transport, port, settings);
      await event.action.showOk();
    } catch (error) {
      streamDeck.logger.warn(error instanceof Error ? error.message : String(error));
      await event.action.showAlert();
    } finally {
      pendingPorts.delete(port);
    }
  }

  async onSendToPlugin(event) {
    const { type, requestId, port } = event.payload ?? {};
    if (
      !transitionActions.has(this.transport) ||
      type !== 'load-transition-targets' ||
      typeof requestId !== 'string'
    ) {
      return;
    }

    let result;
    try {
      result = { targets: await loadTransitionTargets(port) };
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) };
    }
    if (streamDeck.ui.action?.id === event.action.id) {
      await streamDeck.ui.sendToPropertyInspector({
        type: 'transition-targets',
        requestId,
        ...result,
      });
    }
  }
}

for (const action of ['next', 'previous', 'out', ...transitionActions]) {
  streamDeck.actions.registerAction(new TransportKey(action));
}
// Stream Deck versions before 7.1 require legacy settings events.
streamDeck.settings.useLegacySettingsBehavior = true;
streamDeck.connect();
