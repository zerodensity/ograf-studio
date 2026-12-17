import { dataFromSchemaDefaults, mountOGrafGraphic } from './ograf-player.js';
import { createSharedInput } from './shared-input.js';

const layout = document.querySelector('#layout');
const title = document.querySelector('#title');
const stage = document.querySelector('#stage');
const status = document.querySelector('#status');
const feedback = document.querySelector('#feedback');
const errorOutput = document.querySelector('#error');
const retryPreview = document.querySelector('#retry-preview');
const controls = document.querySelector('#controls');
const dockTransport = document.querySelector('#dock-transport');
const operatorFields = document.querySelector('#operator-fields');
const deckRows = new Map();
const moveControls = document.querySelector('#move-controls');
const previewStep = document.querySelector('#preview-step');
const fullscreen = document.querySelector('#fullscreen');
const viewerSyncControl = document.querySelector('#viewer-sync-control');
const viewerSync = document.querySelector('#sync-viewers');
const independentStatus = document.querySelector('#independent-status');
const sharedPointer = document.querySelector('#shared-pointer');
const previewStage = document.querySelector('#preview-stage');
const previewState = document.querySelector('#preview-state');
const programState = document.querySelector('#program-state');
const dockWorkflow = document.querySelector('#dock-workflow');
const dockTemplates = document.querySelector('#dock-templates');
const dockTemplatesToggle = document.querySelector('#dock-templates-toggle');
const dockTemplatesChevron = document.querySelector('#dock-templates-chevron');
const dockTemplateList = document.querySelector('#dock-template-list');

if (new URLSearchParams(location.search).get('embedded') === '1')
  document.documentElement.dataset.embedded = '';
/** The on-air output link: the page shows the graphic alone, so faults go to the console. */
const output = 'output' in document.documentElement.dataset;
/** The dock link: the controls stay open below a small preview, as a panel in OBS. */
const dock = 'dock' in document.documentElement.dataset;

let player;
/**
 * In a dock, this page's own copy of the graphic: { player, currentStep, busy }. It starts off air
 * and only the Preview buttons act on it; the shared session never hears of it.
 */
let preview;
let publicationId;
let announcedPublicationId;
let mounting;
let failedPublicationId;
let retrying;
let data = {};
let canControl = false;
let syncViewers = true;
let syncVersion = -1;
let modeRequest;
let synchronized = false;
let sending;
let appliedRevision = 0;
let appliedFeedSequence = 0;
let serverRevision = 0;
let eventQueue = Promise.resolve();
let refreshForms = () => {};
let currentStep;
let controlsOpen = false;
let controlsPosition;
let drag;
let pointerPosition;
let manifestLocation;
let templatesCollapsed = window.innerWidth <= 600;
let refreshDockTemplates = () => {};
let dockInventory;
let selectedTemplateId;
let nativeCue;
let nativeCueNumber = 0;
let templateTake;
let manifestRevision = 1;
let announcedManifestRevision = 1;
let announcedManifestLocation;
let announcedDockCatalogId;

const sharedInput = createSharedInput({
  url: './input',
  onError: showError,
  onPointer(position) {
    pointerPosition = position;
    placeSharedPointer();
  },
});

function activePreview() {
  return (
    Boolean(player) &&
    publicationId === announcedPublicationId &&
    manifestLocation === announcedManifestLocation &&
    manifestRevision === announcedManifestRevision
  );
}

function independentPreview() {
  return !canControl && !syncViewers;
}

function singleDockWorkflow() {
  return dock && layout.dataset.dockWorkflow === 'single';
}

function showDockWorkflow(value) {
  const mode = value === 'single' ? 'single' : 'dual';
  layout.dataset.dockWorkflow = dockWorkflow.value = mode;
  for (const { group, action, fields } of deckRows.values()) {
    if (action) (singleDockWorkflow() ? group : fields).append(action);
  }
  fitStage();
  refreshForms();
  refreshStatus();
}

function refreshFeedback() {
  const ready = activePreview() && (synchronized || independentPreview());
  title.hidden = status.hidden = ready;
  feedback.hidden = ready && errorOutput.hidden && retryPreview.hidden;
}

/**
 * What a copy of the graphic is showing, for its step indicator. The preview copy is never on
 * air, so it names its two lane states differently.
 */
function stepText(copy, step, shown = 'On air', empty = 'Off air') {
  const slots = copy?.element?.getPlayoutSnapshot?.()?.slots;
  const laneOnAir =
    slots && Object.values(slots).some((slot) => slot.current || slot.incoming || slot.outgoing);
  const stepCount = copy?.manifest.stepCount ?? 0;
  return step === undefined || (slots && !laneOnAir)
    ? laneOnAir
      ? shown
      : empty
    : `Step ${step + 1}${stepCount > 0 ? ` of ${stepCount}` : ''}`;
}

function refreshStatus() {
  const active = activePreview();
  const independent = active && independentPreview();
  const ready = active && (synchronized || independent);
  const operator = active && canControl;
  layout.dataset.role = operator ? 'operator' : independent ? 'independent' : 'viewer';
  layout.dataset.syncViewers = String(syncViewers);
  player?.element?.toggleAttribute?.('inert', !canControl && syncViewers);
  sharedInput.setSession(
    active && synchronized
      ? { publicationId, syncVersion, syncViewers, canSend: canControl, graphic: player.element }
      : null,
  );
  viewerSyncControl.hidden = !operator;
  viewerSync.checked = modeRequest?.value ?? syncViewers;
  viewerSync.disabled = !synchronized || Boolean(modeRequest);
  independentStatus.hidden = !independent;
  if (!active && controlsOpen) {
    controlsOpen = false;
    endDrag();
  }
  controls.hidden = !active || !(dock || controlsOpen);
  if (!controls.hidden && controlsPosition) placeControls(controlsPosition);
  previewStep.textContent = programState.textContent = stepText(player, currentStep);
  previewState.textContent = stepText(preview?.player, preview?.currentStep, 'Showing', 'Empty');
  for (const [deck, row] of deckRows) {
    const local = deck === previewDeck;
    const state = local ? previewState.textContent : programState.textContent;
    const name = dockInventory && (local ? preview?.player : player)?.manifest.name;
    row.status.textContent = row.laneStatus?.() ?? (name ? `${name} · ${state}` : state);
    row.status.title = row.status.textContent;
  }
  if (preview || nativeCue) layout.dataset.preview = '';
  else delete layout.dataset.preview;
  stage.dataset.switching = String(!player && publicationId !== announcedPublicationId);
  const failed = Boolean(failedPublicationId) && failedPublicationId === announcedPublicationId;
  retryPreview.hidden = !failed || Boolean(retrying);
  if (independent) status.textContent = 'Independent viewer';
  else if (ready) status.textContent = canControl ? 'Connected as operator' : 'Connected as viewer';
  else if (retrying) status.textContent = 'Retrying preview…';
  else if (failed) status.textContent = 'Preview failed to load.';
  else if (synchronized && announcedPublicationId === null)
    status.textContent = 'Waiting for Studio to open a template.';
  else if (active || announcedPublicationId === null) status.textContent = 'Reconnecting…';
  else if (announcedPublicationId) status.textContent = 'Loading graphic…';
  else status.textContent = 'Connecting…';
  if (ready) layout.dataset.revision = String(appliedRevision);
  else delete layout.dataset.revision;
  refreshFeedback();
  for (const button of [
    ...dockTransport.querySelectorAll('button'),
    ...operatorFields.querySelectorAll('button'),
  ]) {
    button.disabled =
      button.dataset.unavailable === 'true' ||
      (button.id === 'dock-program-take' && Boolean(preview?.busy)) ||
      (button.dataset.deck === 'preview'
        ? !preview || preview.busy || Boolean(nativeCue) || Boolean(templateTake)
        : !ready ||
          Boolean(sending) ||
          Boolean(templateTake) ||
          (!independent && appliedRevision < serverRevision));
  }
  for (const input of operatorFields.querySelectorAll('input, select, textarea'))
    input.disabled = Boolean(sending) || input.dataset.unavailable === 'true';
  refreshDockTemplates();
}

function showError(error) {
  errorOutput.textContent = error instanceof Error ? error.message : String(error ?? '');
  errorOutput.hidden = !errorOutput.textContent;
  if (output && errorOutput.textContent) console.error('OGraf Live output:', error);
  refreshFeedback();
}

function fitStage() {
  for (const [monitor, copy] of [
    [stage, player],
    [previewStage, preview?.player ?? player],
  ]) {
    const resolution = copy?.renderCharacteristics?.resolution;
    if (!resolution?.width || !resolution?.height) {
      monitor.style.removeProperty('--graphic-width');
      continue;
    }
    const height = dock ? window.innerHeight * 0.4 : window.innerHeight;
    const room = dock
      ? monitor.getBoundingClientRect().width ||
        (preview && !singleDockWorkflow() ? window.innerWidth / 2 : window.innerWidth)
      : window.innerWidth;
    const width = Math.min(room, (height * resolution.width) / resolution.height);
    monitor.style.setProperty('--graphic-width', `${width}px`);
  }
}

function clearDockTemplates() {
  refreshDockTemplates = () => {};
  dockTemplateList.replaceChildren();
  dockTemplates.hidden = true;
  delete layout.dataset.templates;
}

function installDockTemplateLayout() {
  const divider = document.querySelector('#dock-templates-resize');
  const position = document.querySelector('#dock-templates-position');
  const preferenceKey = 'ograf-dock-templates';
  const maxPreferredWidth = 360;
  let preferredWidth = 164;
  let pointer;

  position.value = 'left';
  try {
    const saved = JSON.parse(window.localStorage.getItem(preferenceKey) ?? 'null');
    if (Number.isInteger(saved?.width) && saved.width > 0 && saved.width <= maxPreferredWidth)
      preferredWidth = saved.width;
    if (typeof saved?.collapsed === 'boolean') templatesCollapsed = saved.collapsed;
    if (saved?.position === 'right') position.value = 'right';
  } catch {
    // Docks with unavailable or invalid storage use the initial layout.
  }
  layout.dataset.templatesPosition = position.value;

  const savePreference = () => {
    try {
      window.localStorage.setItem(
        preferenceKey,
        JSON.stringify({
          width: preferredWidth,
          collapsed: templatesCollapsed,
          position: position.value,
        }),
      );
    } catch {
      // The current dock stays interactive when storage is disabled.
    }
  };

  const applyWidth = (requestedWidth) => {
    const maxWidth = Math.max(1, Math.min(maxPreferredWidth, Math.floor(window.innerWidth * 0.45)));
    const minWidth = Math.min(108, maxWidth);
    const width = Math.min(maxWidth, Math.max(minWidth, Math.round(requestedWidth)));
    layout.style.setProperty('--dock-templates-width', `${width}px`);
    divider.setAttribute('aria-valuemin', String(minWidth));
    divider.setAttribute('aria-valuemax', String(maxWidth));
    divider.setAttribute('aria-valuenow', String(width));
    return width;
  };

  applyWidth(preferredWidth);
  window.addEventListener('resize', () => applyWidth(preferredWidth));

  position.addEventListener('change', () => {
    layout.dataset.templatesPosition = position.value;
    setTemplatesCollapsed(templatesCollapsed);
    placeSharedPointer();
    savePreference();
  });

  const resizeDirection = () => (position.value === 'right' ? -1 : 1);
  divider.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary || pointer) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    divider.setPointerCapture(event.pointerId);
    pointer = {
      id: event.pointerId,
      startX: event.clientX,
      startWidth: dockTemplates.getBoundingClientRect().width,
      preferredWidth,
    };
  });
  divider.addEventListener('pointermove', (event) => {
    if (pointer?.id !== event.pointerId || templatesCollapsed) return;
    const distance = (event.clientX - pointer.startX) * resizeDirection();
    if (distance === 0) {
      preferredWidth = pointer.preferredWidth;
      applyWidth(preferredWidth);
    } else {
      preferredWidth = applyWidth(pointer.startWidth + distance);
    }
  });
  divider.addEventListener('lostpointercapture', () => {
    if (pointer && pointer.preferredWidth !== preferredWidth) savePreference();
    pointer = undefined;
  });

  divider.addEventListener('keydown', (event) => {
    const step = 10 * resizeDirection();
    const change = { ArrowLeft: -step, ArrowRight: step, Home: -Infinity, End: Infinity }[
      event.key
    ];
    if (change === undefined) return;
    event.preventDefault();
    preferredWidth = applyWidth(dockTemplates.getBoundingClientRect().width + change);
    savePreference();
  });

  dockTemplatesToggle.addEventListener('click', () => {
    setTemplatesCollapsed(!templatesCollapsed);
    savePreference();
  });
}

function setTemplatesCollapsed(collapsed) {
  templatesCollapsed = collapsed;
  layout.dataset.templates = collapsed ? 'collapsed' : 'expanded';
  dockTemplatesToggle.setAttribute('aria-expanded', String(!collapsed));
  dockTemplatesToggle.title = collapsed ? 'Show templates' : 'Collapse templates';
  dockTemplatesToggle.setAttribute('aria-label', dockTemplatesToggle.title);
  const onRight = layout.dataset.templatesPosition === 'right';
  dockTemplatesChevron.textContent = collapsed !== onRight ? '▶' : '◀';
  fitStage();
}

/** Only generated, package-local static PNGs are accepted, never an arbitrary image URL. */
function dockThumbnailUrl(templateId) {
  const thumbnails = player.manifest.v_ografDockThumbnails;
  const path = thumbnails && Object.hasOwn(thumbnails, templateId) && thumbnails[templateId];
  if (
    typeof path !== 'string' ||
    !/^assets\/dock-thumbnails\/[a-z0-9][a-z0-9_-]*\.png$/i.test(path)
  )
    return undefined;
  return new URL(path, new URL(manifestLocation, location.href)).href;
}

/** Cards select public states. The dual-monitor workflow also rehearses them locally. */
function mountDockTemplates(lanes, selected, cue) {
  const catalog = player.manifest.v_ografDiscovery?.catalog;
  if (!dock || !canControl || !Array.isArray(catalog?.slots) || !Array.isArray(catalog.states))
    return;
  const expectedPublication = publicationId;
  const cards = [];
  for (const slot of catalog.slots) {
    const lane = lanes[slot.id];
    if (!lane) continue;
    const states = catalog.states.filter(
      (state) => state.slotId === slot.id && lane.properties.stateId.enum?.includes(state.id),
    );
    if (!states.length) continue;
    const group = element('section');
    group.className = 'dock-template-lane';
    group.dataset.slotId = slot.id;
    group.append(element('h2', slot.name || slot.id));
    for (const state of states) {
      const name = state.name || state.id;
      const card = button(undefined, () => {
        if (
          publicationId !== expectedPublication ||
          !activePreview() ||
          !canControl ||
          !preview ||
          preview.busy
        )
          return;
        cue(slot.id, state.id);
      });
      card.className = 'dock-template-card';
      Object.assign(card.dataset, {
        slotId: slot.id,
        stateId: state.id,
        templateId: state.templateId,
      });
      card.title = `Preview ${name}`;
      const imageUrl = dockThumbnailUrl(state.templateId);
      if (imageUrl) {
        const image = element('img');
        image.className = 'dock-template-image';
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => {
          image.hidden = true;
        });
        image.src = imageUrl;
        card.append(image);
      }
      const caption = element('span', name);
      caption.className = 'dock-template-name';
      const indicators = element('span');
      indicators.className = 'dock-template-status';
      card.append(caption, indicators);
      group.append(card);
      cards.push({ card, indicators, state });
    }
    dockTemplateList.append(group);
  }
  if (!cards.length) return;
  dockTemplates.hidden = false;
  setTemplatesCollapsed(templatesCollapsed);
  refreshDockTemplates = () => {
    const active = activePreview() && canControl && publicationId === expectedPublication;
    dockTemplates.hidden = !active;
    if (!active) delete layout.dataset.templates;
    else layout.dataset.templates = templatesCollapsed ? 'collapsed' : 'expanded';
    const selection = selected();
    const previewSlots = preview?.player.element?.getPlayoutSnapshot?.()?.slots;
    const programSlots = player?.element?.getPlayoutSnapshot?.()?.slots;
    for (const { card, indicators, state } of cards) {
      const chosen = selection.slotId === state.slotId && selection.stateId === state.id;
      const shown = (slots) => {
        const slot = slots?.[state.slotId];
        return (slot?.incoming ?? slot?.current)?.stateId === state.id;
      };
      card.dataset.selected = String(chosen);
      card.dataset.preview = String(shown(previewSlots));
      card.dataset.program = String(shown(programSlots));
      card.setAttribute('aria-pressed', String(chosen));
      card.disabled = !active || !preview || preview.busy;
      indicators.replaceChildren();
      if (chosen) indicators.append(element('span', 'Selected'));
      for (const [deck, slots] of [
        ['preview', previewSlots],
        ['program', programSlots],
      ]) {
        if (!shown(slots)) continue;
        const badge = element('span', deck === 'preview' ? 'Preview' : 'Program');
        badge.dataset.deck = deck;
        indicators.append(badge);
      }
    }
  };
}

/** Inventory URLs are capability-bearing operator resources, never cross-origin input. */
function operatorResourceUrl(value) {
  if (typeof value !== 'string' || !value) return undefined;
  const base = new URL('./', location.href);
  const url = new URL(value, base);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.origin !== base.origin ||
    !url.pathname.startsWith(base.pathname) ||
    url.username ||
    url.password
  )
    return undefined;
  return url.href;
}

function readDockInventory(snapshot) {
  const value = snapshot.dockTemplates;
  if (!dock || !snapshot.canControl || value === undefined) return undefined;
  if (!value || typeof value.id !== 'string' || !Array.isArray(value.templates))
    throw new Error('The dock template catalog is invalid.');
  const ids = new Set();
  const templates = value.templates.map((item) => {
    const manifestUrl = operatorResourceUrl(item?.manifestUrl);
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) || !manifestUrl)
      throw new Error('The dock template catalog contains an invalid candidate.');
    ids.add(item.id);
    return {
      id: item.id,
      name: typeof item.name === 'string' ? item.name : item.id,
      manifestUrl,
      thumbnailUrl: operatorResourceUrl(item.thumbnailUrl),
    };
  });
  return { id: value.id, activeTemplateId: value.activeTemplateId, templates };
}

function cancelNativeCue() {
  const previous = nativeCue;
  nativeCue = undefined;
  previous?.abort.abort();
  if (previous?.copy?.busy)
    void previous.copy.player.stop({ skipAnimation: true }).catch(() => undefined);
}

/** Standalone graphics can finish Load before an ordinary image has decoded. */
async function waitForGraphicImages(copy, signal) {
  const images = new Set();
  function visit(root) {
    if (!root?.querySelectorAll) return;
    for (const image of root.querySelectorAll('img')) images.add(image);
    if (root.shadowRoot) visit(root.shadowRoot);
    for (const element of root.querySelectorAll('*'))
      if (element.shadowRoot) visit(element.shadowRoot);
  }
  visit(copy.element);
  await Promise.all(
    [...images].map(
      (image) =>
        new Promise((resolve, reject) => {
          const source = image.currentSrc || image.src;
          if (!source) {
            resolve();
            return;
          }
          const cleanup = () => {
            image.removeEventListener('load', loaded);
            image.removeEventListener('error', failed);
            signal?.removeEventListener('abort', aborted);
          };
          const finish = (error) => {
            cleanup();
            if (error) reject(error);
            else resolve();
          };
          const failed = () =>
            finish(new Error('An image in the selected template could not be decoded.'));
          const aborted = () => finish(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          const loaded = () => {
            if (
              (image.currentSrc || image.src) !== source ||
              !image.complete ||
              image.naturalWidth <= 0 ||
              image.naturalHeight <= 0
            )
              failed();
            else finish();
          };
          signal?.addEventListener('abort', aborted, { once: true });
          if (signal?.aborted) {
            aborted();
            return;
          }
          if (typeof image.decode === 'function')
            void Promise.resolve()
              .then(() => image.decode())
              .then(loaded, failed);
          else if (image.complete) loaded();
          else {
            image.addEventListener('load', loaded, { once: true });
            image.addEventListener('error', failed, { once: true });
          }
        }),
    ),
  );
}

function nativeCandidateReady() {
  return (
    preview?.prepared &&
    !preview.busy &&
    !nativeCue &&
    preview.catalogId === dockInventory?.id &&
    dockInventory?.id === announcedDockCatalogId &&
    preview.templateId === selectedTemplateId
  );
}

function mountNativeDockTemplates() {
  const catalogId = dockInventory.id;
  const cards = [];
  const group = element('section');
  group.className = 'dock-template-lane';
  group.append(element('h2', 'Templates'));
  for (const template of dockInventory.templates) {
    const card = button(undefined, () => {
      if (
        dockInventory?.id !== catalogId ||
        announcedDockCatalogId !== catalogId ||
        !canControl ||
        templateTake
      )
        return;
      void cueNativeTemplate(template);
    });
    card.className = 'dock-template-card';
    card.dataset.templateId = template.id;
    card.title = `Preview ${template.name}`;
    if (template.thumbnailUrl) {
      const image = element('img');
      image.className = 'dock-template-image';
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.src = template.thumbnailUrl;
      image.addEventListener('error', () => {
        image.hidden = true;
      });
      card.append(image);
    }
    const caption = element('span', template.name);
    caption.className = 'dock-template-name';
    const indicators = element('span');
    indicators.className = 'dock-template-status';
    card.append(caption, indicators);
    group.append(card);
    cards.push({ card, indicators, template });
  }
  dockTemplateList.append(group);
  if (!cards.length) return;
  dockTemplates.hidden = false;
  setTemplatesCollapsed(templatesCollapsed);
  refreshDockTemplates = () => {
    const active = Boolean(dockInventory) && dockInventory.id === catalogId && canControl;
    dockTemplates.hidden = !active;
    if (!active) delete layout.dataset.templates;
    else layout.dataset.templates = templatesCollapsed ? 'collapsed' : 'expanded';
    for (const { card, indicators, template } of cards) {
      const selected = selectedTemplateId === template.id;
      const rehearsed =
        preview?.catalogId === catalogId &&
        preview.templateId === template.id &&
        preview.currentStep !== undefined;
      const onAir = dockInventory?.activeTemplateId === template.id && currentStep !== undefined;
      card.dataset.selected = String(selected);
      card.dataset.preview = String(rehearsed);
      card.dataset.program = String(onAir);
      card.setAttribute('aria-pressed', String(selected));
      card.disabled = !active || Boolean(templateTake);
      indicators.replaceChildren();
      if (selected) indicators.append(element('span', nativeCue ? 'Loading…' : 'Selected'));
      for (const [deck, showing] of [
        ['preview', rehearsed],
        ['program', onAir],
      ]) {
        if (!showing) continue;
        const badge = element('span', deck === 'preview' ? 'Preview' : 'Program');
        badge.dataset.deck = deck;
        indicators.append(badge);
      }
    }
  };
}

async function disposePreview(copy) {
  if (!copy) return;
  // Stop a native Play before disposal so a superseded rehearsal cannot keep sounding.
  if (copy.busy) await copy.player.stop({ skipAnimation: true }).catch(() => undefined);
  await copy.player.dispose();
}

/** Decode/load on a hidden host first; a failed rehearsal never changes the shared Program. */
async function cueNativeTemplate(template) {
  cancelNativeCue();
  const request = {
    number: ++nativeCueNumber,
    catalogId: dockInventory.id,
    templateId: template.id,
    abort: new AbortController(),
  };
  nativeCue = request;
  selectedTemplateId = template.id;
  const host = element('div');
  host.className = 'dock-staged-copy';
  previewStage.append(host);
  showError();
  refreshForms();
  refreshStatus();
  let copy;
  const current = () =>
    nativeCue === request &&
    dockInventory?.id === request.catalogId &&
    announcedDockCatalogId === request.catalogId &&
    canControl;
  try {
    const next = await mountOGrafGraphic({
      container: host,
      manifestUrl: template.manifestUrl,
      signal: request.abort.signal,
    });
    copy = {
      player: next,
      data: dataFromSchemaDefaults(next.manifest.schema) ?? {},
      currentStep: undefined,
      busy: true,
      catalogId: request.catalogId,
      templateId: template.id,
      prepared: false,
      host,
    };
    request.copy = copy;
    await waitForGraphicImages(next, request.abort.signal);
    if (!current()) return;
    const previous = preview;
    await disposePreview(previous);
    if (!current()) return;
    preview = copy;
    host.className = 'dock-preview-copy';
    previewStage.replaceChildren(host);
    fitStage();
    mountControls();
    refreshStatus();
    const change = await runCommandOn(next, { kind: 'play', delta: 1 }, {});
    await waitForGraphicImages(next, request.abort.signal);
    if (!current() || preview !== copy) return;
    copy.currentStep = change.currentStep;
    copy.prepared = true;
  } catch (error) {
    if (current() && !request.abort.signal.aborted)
      showError(`Preview: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (copy) copy.busy = false;
    if (nativeCue === request) nativeCue = undefined;
    if (!copy || preview !== copy) {
      await disposePreview(copy).catch(() => undefined);
      host.remove();
    }
    if (dockInventory?.id === request.catalogId) {
      refreshForms();
      refreshStatus();
    }
  }
}

async function takeNativeTemplate(form) {
  if (
    !nativeCandidateReady() ||
    !activePreview() ||
    !synchronized ||
    !canControl ||
    templateTake ||
    sending ||
    appliedRevision < serverRevision
  )
    return;
  const copy = preview;
  const request = { publicationId, revision: appliedRevision, abort: new AbortController() };
  templateTake = request;
  showError();
  refreshStatus();
  try {
    const values = form.read(false);
    if (Object.keys(form.read(true)).length) {
      await copy.player.update(values);
      copy.data = { ...copy.data, ...values };
      form.settle();
    }
    await waitForGraphicImages(copy.player, request.abort.signal);
    if (
      preview !== copy ||
      !nativeCandidateReady() ||
      request.publicationId !== publicationId ||
      request.revision !== appliedRevision ||
      !activePreview()
    )
      return;
    const response = await fetch('./take-template', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: request.abort.signal,
      body: JSON.stringify({
        publicationId: request.publicationId,
        expectedRevision: request.revision,
        templateId: copy.templateId,
        ...(Object.keys(values).length ? { data: values } : {}),
      }),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result?.error || `Template Take failed (HTTP ${response.status}).`);
    if (Number.isSafeInteger(result.revision))
      serverRevision = Math.max(serverRevision, result.revision);
    // The server snapshot owns the new Program; never run a local replacement here.
  } catch (error) {
    if (!request.abort.signal.aborted && templateTake === request) showError(error);
  } finally {
    if (templateTake === request) templateTake = undefined;
    refreshForms();
    refreshStatus();
  }
}

function placeSharedPointer() {
  const bounds = pointerPosition && player?.element?.getBoundingClientRect();
  sharedPointer.hidden = !bounds?.width || !bounds.height;
  if (sharedPointer.hidden) return;
  sharedPointer.style.left = `${bounds.left + pointerPosition.x * bounds.width}px`;
  sharedPointer.style.top = `${bounds.top + pointerPosition.y * bounds.height}px`;
}

function placeControls({ left, top }) {
  const freeX = Math.max(0, window.innerWidth - controls.offsetWidth);
  const freeY = Math.max(0, window.innerHeight - controls.offsetHeight);
  const marginX = Math.min(14, freeX / 2);
  const marginY = Math.min(14, freeY / 2);
  controlsPosition = {
    left: Math.max(marginX, Math.min(freeX - marginX, left)),
    top: Math.max(marginY, Math.min(freeY - marginY, top)),
  };
  Object.assign(controls.style, {
    left: `${controlsPosition.left}px`,
    top: `${controlsPosition.top}px`,
    right: 'auto',
    bottom: 'auto',
  });
}

function endDrag() {
  if (!drag) return;
  const { pointerId } = drag;
  drag = undefined;
  moveControls.classList.remove('is-dragging');
  if (moveControls.hasPointerCapture(pointerId)) moveControls.releasePointerCapture(pointerId);
}

function showControls(open) {
  controlsOpen = open && !output;
  if (!open) endDrag();
  refreshStatus();
}

function installPopup() {
  layout.addEventListener('contextmenu', (event) => {
    if (!activePreview()) return;
    event.preventDefault();
    if (dock || controls.contains(event.target)) return;
    endDrag();
    controlsPosition = { left: event.clientX, top: event.clientY };
    showControls(true);
  });
  layout.addEventListener(
    'pointerdown',
    (event) => {
      if (controlsOpen && event.button === 0 && !controls.contains(event.target))
        showControls(false);
    },
    true,
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && controlsOpen) {
      event.preventDefault();
      showControls(false);
    } else if (
      event.key.toLowerCase() === 'd' &&
      activePreview() &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.target?.closest?.('input, select, textarea, [contenteditable="true"]')
    ) {
      event.preventDefault();
      showControls(!controlsOpen);
    }
  });

  moveControls.addEventListener('pointerdown', (event) => {
    if (dock || controls.hidden || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const { left, top } = controls.getBoundingClientRect();
    drag = { pointerId: event.pointerId, left, top, x: event.clientX, y: event.clientY };
    moveControls.setPointerCapture(event.pointerId);
    moveControls.classList.add('is-dragging');
  });
  moveControls.addEventListener('pointermove', (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    event.preventDefault();
    placeControls({
      left: drag.left + event.clientX - drag.x,
      top: drag.top + event.clientY - drag.y,
    });
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    moveControls.addEventListener(type, (event) => {
      if (drag?.pointerId === event.pointerId) endDrag();
    });

  const resized = () => {
    fitStage();
    placeSharedPointer();
    if (!controls.hidden && controlsPosition) placeControls(controlsPosition);
  };
  window.addEventListener('resize', resized);
  fullscreen.hidden =
    typeof layout.requestFullscreen !== 'function' || typeof document.exitFullscreen !== 'function';
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await layout.requestFullscreen();
    } catch (error) {
      showError(error);
    }
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
    resized();
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function labelField(caption, input) {
  const field = element('label');
  field.className = 'preview-data-row';
  field.append(element('span', caption), input);
  return field;
}

function selectField(label, schema, value) {
  const select = element('select');
  for (const option of schema.enum ?? [])
    select.add(new Option(schema.gddOptions?.labels?.[option] ?? option, option));
  if (value !== undefined) select.value = value;
  return { select, field: labelField(label, select) };
}

function button(label, run) {
  const result = element('button', label);
  result.type = 'button';
  result.addEventListener('click', () => {
    try {
      run();
    } catch (error) {
      showError(error);
    }
  });
  return result;
}

function panel(label, parent = operatorFields) {
  const group = element('fieldset');
  group.append(element('legend', label));
  parent.append(group);
  return group;
}

function row() {
  const group = element('div');
  group.className = 'preview-controls-row';
  return group;
}

/** Match the slot/state conditions emitted by Studio's coordinated export. */
function propertiesFor(schema, values) {
  const properties = { ...schema?.properties };
  for (const condition of schema?.allOf ?? []) {
    const when = Object.entries(condition.if?.properties ?? {});
    if (
      when.length &&
      when.every(([key, rule]) => Object.hasOwn(rule, 'const') && values[key] === rule.const)
    )
      Object.assign(properties, propertiesFor(condition.then, values));
  }
  return properties;
}

function publicValue(schema, value) {
  if (Array.isArray(value)) return value.map((item) => publicValue(schema?.items, item));
  if (!value || typeof value !== 'object' || !schema?.properties) return value;
  // An open object with no declared children carries arbitrary records (for
  // example ticker items). Projecting it onto an empty key list erases the feed.
  if (schema.additionalProperties !== false && !Object.keys(schema.properties).length) return value;
  return Object.fromEntries(
    Object.entries(schema.properties)
      .filter(([key]) => Object.hasOwn(value, key))
      .map(([key, child]) => [key, publicValue(child, value[key])]),
  );
}

function numericMultiple(value) {
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function isMultipleOf(value, step) {
  const quotient = value / step;
  return (
    Number.isFinite(quotient) &&
    Math.abs(quotient - Math.round(quotient)) <=
      Math.min(1e-7, Number.EPSILON * 16 * Math.max(1, Math.abs(quotient)))
  );
}

/** The integer lattice shared by an integer field and its decimal multipleOf constraint. */
function integerStep(multiple) {
  if (multiple === undefined) return 1;
  const [coefficient, power = '0'] = String(multiple).split('e');
  const decimals = (coefficient.split('.')[1] ?? '').length - Number(power);
  const numerator = Number(coefficient.replace('.', '')) * 10 ** Math.max(0, -decimals);
  const denominator = 10 ** Math.max(0, decimals);
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator)) return undefined;
  let a = numerator;
  let b = denominator;
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return numerator / a;
}

function numericFieldSettings(property) {
  const multiple = numericMultiple(property.multipleOf);
  const step = property.type === 'integer' ? integerStep(multiple) : multiple;
  const minimum = property.minimum;
  const maximum = property.maximum;
  // HTML steps start at min; JSON Schema multipleOf always starts at zero.
  const inputStep =
    step !== undefined && (!Number.isFinite(minimum) || isMultipleOf(minimum, step))
      ? String(step)
      : 'any';
  if (
    !Number.isFinite(minimum) ||
    !Number.isFinite(maximum) ||
    minimum >= maximum ||
    (property.type === 'integer' && step === undefined)
  )
    return { inputStep };
  if (step === undefined) return { inputStep, range: { min: minimum, max: maximum, step: 'any' } };
  const lower = minimum / step;
  const upper = maximum / step;
  if (
    !Number.isFinite(lower) ||
    !Number.isFinite(upper) ||
    Math.max(Math.abs(lower), Math.abs(upper)) > Number.MAX_SAFE_INTEGER
  )
    return { inputStep };
  const tolerance = (value) => Number.EPSILON * 8 * Math.max(1, Math.abs(value));
  const product = (index) => Number((index * step).toPrecision(15));
  let first = Math.ceil(lower - tolerance(lower));
  let last = Math.floor(upper + tolerance(upper));
  if (product(first) < minimum) first++;
  if (product(last) > maximum) last--;
  const min = product(first);
  const max = product(last);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return { inputStep };
  return { inputStep, range: { min, max, step: String(step) } };
}

function dataFields(container, schema, initial, onLaneChange) {
  const fields = new Map();
  container.replaceChildren();
  for (const [key, property] of Object.entries(schema?.properties ?? {})) {
    if (property.readOnly) continue;
    const choices = property.enum;
    const numeric = property.type === 'number' || property.type === 'integer';
    const boolean = property.type === 'boolean';
    const json = !['string', 'integer', 'number', 'boolean'].includes(property.type);
    const color =
      !choices &&
      property.type === 'string' &&
      ['color-rrggbb', 'color-rrggbbaa'].includes(property.gddType);
    const rgba = color && property.gddType === 'color-rrggbbaa';
    const caption = property.title || key;
    const numericSettings = numeric ? numericFieldSettings(property) : undefined;
    const input = element(choices ? 'select' : json ? 'textarea' : 'input');
    input.name = key;
    input.required = !boolean && (schema.required ?? []).includes(key);
    if (choices) {
      input.add(new Option('Choose…', ''));
      choices.forEach((value, index) => {
        input.add(new Option(property.gddOptions?.labels?.[value] ?? String(value), String(index)));
      });
    } else if (boolean) input.type = 'checkbox';
    else if (numeric) {
      input.type = 'number';
      input.step = numericSettings.inputStep;
      if (Number.isFinite(property.minimum)) input.min = String(property.minimum);
      if (Number.isFinite(property.maximum)) input.max = String(property.maximum);
    } else if (json) input.rows = 3;
    else {
      input.type = 'text';
      if (Number.isInteger(property.maxLength)) input.maxLength = property.maxLength;
    }

    input.setAttribute('aria-label', color ? `${caption} hex` : caption);
    let control = input;
    let swatch;
    let alpha;
    let slider;
    let lastColor;
    let colorIssue = '';
    const markInvalid = (field, message) => {
      field.setCustomValidity(message);
      field.setAttribute('aria-invalid', String(Boolean(message)));
    };
    if (color) {
      control = element('div');
      control.className = 'dock-color-field';
      swatch = element('input');
      swatch.type = 'color';
      swatch.className = 'dock-color-swatch';
      swatch.setAttribute('aria-label', caption);
      input.className = 'dock-color-hex';
      input.spellcheck = false;
      control.append(swatch, input);
      if (rgba) {
        const opacity = element('span');
        opacity.className = 'dock-color-opacity';
        alpha = element('input');
        alpha.type = 'number';
        alpha.className = 'dock-color-alpha';
        alpha.min = '0';
        alpha.max = '100';
        alpha.step = 'any';
        alpha.setAttribute('aria-label', `${caption} opacity percent`);
        const unit = element('span', '%');
        unit.setAttribute('aria-hidden', 'true');
        opacity.append(alpha, unit);
        control.append(opacity);
      }
    } else if (numericSettings?.range && !choices) {
      control = element('div');
      control.className = 'dock-number-field';
      slider = element('input');
      slider.type = 'range';
      slider.className = 'dock-number-slider';
      slider.min = String(numericSettings.range.min);
      slider.max = String(numericSettings.range.max);
      slider.step = numericSettings.range.step;
      slider.setAttribute('aria-label', `${caption} slider`);
      input.className = 'dock-number-value';
      control.append(slider, input);
    }

    let changed = false;
    let current;
    const normalizeColor = (value) => {
      const text = String(value ?? '').trim();
      if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(text)) return undefined;
      if (!rgba && text.length !== 7) return undefined;
      return rgba
        ? `${text.slice(0, 7)}${text.length === 9 ? text.slice(7) : lastColor?.slice(7) || 'ff'}`.toLowerCase()
        : text.toLowerCase();
    };
    function refreshColor(value) {
      const valid = normalizeColor(value);
      if (valid) {
        lastColor = valid;
        input.value = valid;
        swatch.value = valid.slice(0, 7);
        if (alpha)
          alpha.value = String(Math.round((parseInt(valid.slice(7), 16) / 255) * 1000) / 10);
      } else if (!String(value ?? '').trim()) {
        input.value = '';
        lastColor = undefined;
        swatch.value = '#000000';
        if (alpha) alpha.value = '';
      }
      colorIssue =
        valid || !String(value ?? '').trim()
          ? ''
          : rgba
            ? 'Use #RRGGBB or #RRGGBBAA.'
            : 'Use #RRGGBB.';
      markInvalid(input, colorIssue);
      if (alpha) {
        markInvalid(alpha, '');
        alpha.dataset.unavailable = String(!lastColor);
        alpha.disabled = !lastColor;
      }
      swatch.dataset.unset = String(!lastColor);
    }
    function numericIssue() {
      if (input.validity?.badInput) return 'Enter a finite number.';
      if (!input.value.trim()) return '';
      const value = input.valueAsNumber;
      if (!Number.isFinite(value)) return 'Enter a finite number.';
      if (property.type === 'integer' && !Number.isInteger(value)) return 'Enter a whole number.';
      if (Number.isFinite(property.minimum) && value < property.minimum)
        return `Use ${property.minimum} or greater.`;
      if (Number.isFinite(property.maximum) && value > property.maximum)
        return `Use ${property.maximum} or less.`;
      const multiple = numericMultiple(property.multipleOf);
      if (multiple !== undefined && !isMultipleOf(value, multiple))
        return `Use a multiple of ${multiple}.`;
      return '';
    }
    function refreshNumber() {
      const issue = numericIssue();
      markInvalid(input, issue);
      if (!slider) return;
      if (!issue && input.value.trim()) {
        slider.value = input.value;
        slider.setAttribute('aria-valuetext', input.value);
      } else {
        if (!slider.value) slider.value = slider.min;
        slider.setAttribute('aria-valuetext', issue || 'Not set');
      }
      slider.dataset.unset = String(!input.value.trim());
    }
    function write(value) {
      current = value;
      if (choices) {
        const index = choices.findIndex(
          (choice) => JSON.stringify(choice) === JSON.stringify(value),
        );
        input.value = index < 0 ? '' : String(index);
      } else if (boolean) input.checked = value === true;
      else input.value = value === undefined ? '' : json ? JSON.stringify(value) : String(value);
      if (color) refreshColor(value);
      else if (numeric && !choices) refreshNumber();
    }
    function read() {
      if (color && colorIssue) {
        input.reportValidity();
        if (alpha) alpha.reportValidity();
        throw new Error(`${caption}: ${colorIssue}`);
      }
      if (numeric && !choices) refreshNumber();
      if (!input.checkValidity()) {
        input.reportValidity();
        throw new Error(`Check the value for ${property.title || key}.`);
      }
      if (!changed && current === undefined && !input.required) return undefined;
      if (choices) return input.value === '' ? undefined : choices[Number(input.value)];
      if (boolean) return input.checked;
      if (numeric) {
        const issue = numericIssue();
        if (issue) throw new Error(`${caption}: ${issue}`);
        return input.value === '' ? undefined : input.valueAsNumber;
      }
      if (color) return input.value.trim() ? normalizeColor(input.value) : undefined;
      if (!json) return input.value;
      if (!input.value.trim()) return undefined;
      const value = JSON.parse(input.value);
      if (
        property.type === 'object' &&
        (!value || typeof value !== 'object' || Array.isArray(value))
      )
        throw new Error(`${property.title || key} must be a JSON object.`);
      if (property.type === 'array' && !Array.isArray(value))
        throw new Error(`${property.title || key} must be a JSON array.`);
      return property.additionalProperties === true ? value : publicValue(property, value);
    }
    write(
      publicValue(property, Object.hasOwn(initial ?? {}, key) ? initial[key] : property.default),
    );
    input.addEventListener('input', () => {
      changed = true;
      if (color) refreshColor(input.value);
      else if (numeric && !choices) refreshNumber();
    });
    input.addEventListener('change', () => {
      changed = true;
      if (color) refreshColor(input.value);
      else if (numeric && !choices) refreshNumber();
      if (key === 'slotId') onLaneChange?.(read());
    });
    if (swatch) {
      const chooseColor = () => {
        changed = true;
        refreshColor(`${swatch.value}${rgba ? lastColor?.slice(7) || 'ff' : ''}`);
      };
      swatch.addEventListener('input', chooseColor);
      swatch.addEventListener('change', chooseColor);
    }
    if (alpha) {
      const chooseAlpha = (commit) => {
        changed = true;
        markInvalid(alpha, '');
        const draft = alpha.value;
        const value = alpha.value.trim() ? alpha.valueAsNumber : NaN;
        if (
          !lastColor ||
          !Number.isFinite(value) ||
          value < 0 ||
          value > 100 ||
          !alpha.checkValidity()
        ) {
          colorIssue = 'Opacity must be between 0 and 100.';
          markInvalid(alpha, colorIssue);
          return;
        }
        refreshColor(
          `${lastColor.slice(0, 7)}${Math.round((value / 100) * 255)
            .toString(16)
            .padStart(2, '0')}`,
        );
        if (!commit) alpha.value = draft;
      };
      alpha.addEventListener('input', () => chooseAlpha(false));
      alpha.addEventListener('change', () => chooseAlpha(true));
    }
    if (slider) {
      const slide = () => {
        changed = true;
        input.value = slider.value;
        refreshNumber();
      };
      slider.addEventListener('input', slide);
      slider.addEventListener('change', slide);
    }
    container.append(labelField(caption, control));
    fields.set(key, {
      read,
      changed: () => changed,
      settle: () => {
        if (changed) current = read();
        changed = false;
      },
      refresh: (value) => {
        const next = publicValue(property, value);
        if (!changed && JSON.stringify(next) !== JSON.stringify(current)) write(next);
      },
    });
  }
  return {
    changed: () => [...fields.values()].some((field) => field.changed()),
    read(changesOnly) {
      return Object.fromEntries(
        [...fields]
          .filter(([, field]) => !changesOnly || field.changed())
          .map(([key, field]) => [key, field.read()])
          .filter(([, value]) => value !== undefined),
      );
    },
    settle() {
      for (const field of fields.values()) field.settle();
    },
    refresh(values) {
      for (const [key, field] of fields) if (Object.hasOwn(values, key)) field.refresh(values[key]);
    },
  };
}

async function requestState(signal) {
  const response = await fetch('./state', { cache: 'no-store', signal });
  // Reopen the fixed Dock on its pairing form if Studio revoked direct local access.
  if (response.status === 401 && location.pathname === '/dock/') location.reload();
  if (!response.ok) throw new Error(`Could not read the shared session (HTTP ${response.status}).`);
  return response.json();
}

function requestId() {
  // LAN HTTP can lack randomUUID(). getRandomValues() is available on insecure origins.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function finishSending(request) {
  if (sending !== request) return;
  sending = undefined;
  refreshStatus();
}

async function setViewerSync(value) {
  if (!canControl || !synchronized || modeRequest) {
    refreshStatus();
    return;
  }
  const request = { value, version: undefined };
  modeRequest = request;
  showError();
  refreshStatus();
  try {
    const response = await fetch('./mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncViewers: value }),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || `Could not change viewer mode (HTTP ${response.status}).`);
    if (!Number.isSafeInteger(result.syncVersion)) throw new Error('Invalid viewer mode response.');
    request.version = result.syncVersion;
  } catch (error) {
    showError(error);
  } finally {
    if (request.version === undefined || request.version <= syncVersion) modeRequest = undefined;
    refreshStatus();
  }
}

async function sendCommand(command, form) {
  const independent = independentPreview();
  if (
    !activePreview() ||
    sending ||
    (!independent && (!synchronized || !canControl || appliedRevision < serverRevision))
  )
    return;
  const request = { publicationId, abort: new AbortController() };
  sending = request;
  showError();
  refreshStatus();
  if (independent) {
    const expectedMode = syncVersion;
    enqueue(async () => {
      try {
        if (!independentPreview() || syncVersion !== expectedMode) return;
        await runGraphicCommand(command, {}, request.publicationId);
        if (sending !== request) return;
        form?.settle();
        refreshForms();
      } catch (error) {
        if (sending === request) showError(error);
      } finally {
        finishSending(request);
      }
    }, request.publicationId);
    return;
  }
  try {
    const response = await fetch('./command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: request.abort.signal,
      body: JSON.stringify({
        publicationId: request.publicationId,
        requestId: requestId(),
        expectedRevision: serverRevision,
        command,
      }),
    });
    const result = await response.json();
    if (sending !== request) return;
    if (!response.ok) {
      if (response.status === 409) enqueue(() => recoverSnapshot(request.publicationId));
      throw new Error(
        result.message || result.error || `Command rejected (HTTP ${response.status}).`,
      );
    }
    serverRevision = Math.max(serverRevision, result.revision);
    form?.settle();
    refreshForms();
  } catch (error) {
    if (sending === request) showError(error);
  } finally {
    finishSending(request);
  }
}

/**
 * A deck is one copy of the graphic that a set of buttons acts on: the shared session, or in a
 * dock this page's own preview copy.
 */
const programDeck = {
  step: () => currentStep,
  slots: () => player.element.getPlayoutSnapshot?.()?.slots,
  // The shared session takes the fields that changed and then counts them as sent.
  values: (form) => form.read(true),
  run: (command, form) => void sendCommand(command, form),
};
const previewDeck = {
  step: () => preview?.currentStep,
  slots: () => preview?.player.element?.getPlayoutSnapshot?.()?.slots,
  // The preview shows the form as it stands and leaves its changes for the shared session.
  values: (form) => form.read(false),
  run: (command) => void sendPreviewCommand(command),
};

function decks() {
  return preview ? [previewDeck, programDeck] : [programDeck];
}

/** The dock's transport groups sit directly below their named monitors. */
function deckRow(deck) {
  const group = row();
  if (dock) {
    const local = deck === previewDeck;
    group.dataset.deck = local ? 'preview' : 'program';
    group.className += ' deck-row';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', local ? 'Preview playback' : 'Program playback');
    const heading = element('div');
    heading.className = 'dock-deck-heading';
    const status = element('span');
    heading.append(element('strong', local ? 'Preview' : 'Program'), status);
    group.append(heading);
    deckRows.set(deck, { group, status });
  }
  return group;
}

function deckButton(deck, label, run) {
  const result = button(label, run);
  if (dock) result.dataset.deck = deck === previewDeck ? 'preview' : 'program';
  return result;
}

// Keep action parameters with the properties. Move the same trigger with its
// deck on a layout change, without rebuilding a form or losing an edit.
function appendAction(fields, deck, run) {
  const action = deckButton(deck, deck === previewDeck ? 'Preview action' : 'Run action', run);
  const row = deckRows.get(deck);
  if (row) Object.assign(row, { action, fields });
  (row && singleDockWorkflow() ? row.group : fields).append(action);
}

function mountLaneControls(lanes, actions) {
  const group = panel('Transition lanes');
  const slots = Object.keys(lanes);
  const lane = selectField(
    'Lane',
    {
      enum: slots,
      gddOptions: { labels: Object.fromEntries(slots.map((id) => [id, lanes[id].title || id])) },
    },
    slots[0],
  );
  const stateHost = element('div');
  const fieldsHost = element('div');
  fieldsHost.className = 'preview-data-form';
  const laneStatus = element('p');
  laneStatus.id = 'lane-status';
  let state;
  let form;
  const slot = (deck) => deck.slots()?.[lane.select.value];
  const onAir = (deck) => slot(deck)?.incoming ?? slot(deck)?.current;
  const active = () => onAir(programDeck);
  function laneState(deck) {
    const selection = onAir(deck);
    const labels = lanes[lane.select.value]?.properties?.stateId?.gddOptions?.labels;
    if (!selection) return deck === previewDeck ? 'Empty' : 'Off air';
    const stateName = labels?.[selection.stateId] ?? selection.stateId;
    return deck === previewDeck ? `Showing: ${stateName}` : `On air: ${stateName}`;
  }
  const transports = decks().map((deck) => {
    const buttons = deckRow(deck);
    const programLane = dock && deck === programDeck;
    if (dock)
      deckRows.get(deck).laneStatus = () =>
        `${lanes[lane.select.value]?.title || lane.select.value} · ${laneState(deck)}`;
    const take = deckButton(deck, 'Take', () => {
      const values = deck.values(form);
      deck.run(
        {
          kind: 'action',
          actionId: 'transition.take',
          payload: {
            slotId: lane.select.value,
            stateId: state.select.value,
            ...(Object.keys(values).length ? { data: values } : {}),
          },
        },
        form,
      );
    });
    if (programLane) take.className = 'dock-lane-take';
    buttons.append(take);
    const patch = actions.has('transition.patch')
      ? deckButton(deck, deck === previewDeck ? 'Update' : 'Update on air', () => {
          const values = deck.values(form);
          if (!Object.keys(values).length) {
            showError('Change a data field first.');
            return;
          }
          deck.run(
            {
              kind: 'action',
              actionId: 'transition.patch',
              payload: { slotId: lane.select.value, stateId: state.select.value, data: values },
            },
            form,
          );
        })
      : null;
    if (patch) buttons.append(patch);
    const out = actions.has('transition.out')
      ? deckButton(deck, 'Take Out', () =>
          deck.run({
            kind: 'action',
            actionId: 'transition.out',
            payload: { slotId: lane.select.value },
          }),
        )
      : null;
    if (out) buttons.append(out);
    return {
      buttons,
      refresh() {
        const selection = onAir(deck);
        if (programLane) take.textContent = singleDockWorkflow() ? 'Take to Program' : 'Take';
        take.dataset.unavailable = String(!state.select.value);
        if (patch)
          patch.dataset.unavailable = String(
            !selection || state.select.value !== selection.stateId,
          );
        if (out) out.dataset.unavailable = String(!selection && !slot(deck)?.pending);
      },
    };
  });
  group.append(lane.field, stateHost, laneStatus, fieldsHost);
  (dock ? dockTransport : group).append(...transports.map(({ buttons }) => buttons));

  const refresh = () => {
    const selection = active();
    laneStatus.textContent = laneState(programDeck);
    for (const transport of transports) transport.refresh();
    if (selection?.stateId === state.select.value) form.refresh(selection.data ?? {});
    refreshStatus();
  };
  function showFields() {
    const schema = propertiesFor(lanes[lane.select.value], { stateId: state.select.value }).data;
    const selection = active();
    form = dataFields(
      fieldsHost,
      state.select.value ? schema : {},
      selection?.stateId === state.select.value ? selection.data : dataFromSchemaDefaults(schema),
    );
    refresh();
  }
  function showStates(requestedState) {
    const schema = lanes[lane.select.value].properties.stateId;
    state = selectField(
      'Template state',
      schema,
      (typeof requestedState === 'string' ? requestedState : undefined) ||
        active()?.stateId ||
        schema.default ||
        schema.enum?.find(Boolean) ||
        '',
    );
    stateHost.replaceChildren(state.field);
    state.select.addEventListener('change', showFields);
    showFields();
  }
  lane.select.addEventListener('change', showStates);
  showStates();
  mountDockTemplates(
    lanes,
    () => ({ slotId: lane.select.value, stateId: state.select.value }),
    (slotId, stateId) => {
      if (lane.select.value !== slotId || state.select.value !== stateId) {
        lane.select.value = slotId;
        showStates(stateId);
      }
      const values = previewDeck.values(form);
      previewDeck.run({
        kind: 'action',
        actionId: 'transition.take',
        payload: { slotId, stateId, ...(Object.keys(values).length ? { data: values } : {}) },
      });
    },
  );
  refreshDockTemplates();
  return refresh;
}

function deckUpdateButton(identity, deck, form) {
  const update = deckButton(
    identity,
    identity === previewDeck ? 'Preview data' : 'Update data',
    () => {
      const values = deck.values(form);
      if (Object.keys(values).length) deck.run({ kind: 'update', data: values }, form);
      else showError('Change a data field first.');
    },
  );
  if (dock) update.className = 'dock-transport-update';
  return update;
}

function mountSingleControls(schema) {
  const transports = decks().map((deck) => {
    const buttons = deckRow(deck);
    const back = deckButton(deck, '⏮ Back', () => deck.run({ kind: 'play', delta: -1 }));
    back.title = 'Go back one step';
    const take = deckButton(deck, 'Take In ▶', () => deck.run({ kind: 'play', delta: 1 }));
    buttons.append(
      back,
      take,
      deckButton(deck, 'Take Out', () => deck.run({ kind: 'stop' })),
    );
    (dock ? dockTransport : operatorFields).append(buttons);
    return {
      deck,
      buttons,
      refresh() {
        back.dataset.unavailable = String(deck.step() === undefined);
        take.textContent = deck.step() === undefined ? 'Take In ▶' : 'Next ⏭';
      },
    };
  });
  let form;
  let take;
  const mayTake = () =>
    singleDockWorkflow() &&
    preview?.currentStep !== undefined &&
    !preview.busy &&
    (currentStep !== preview.currentStep || form?.changed());
  function refreshTake() {
    if (!take) return;
    take.dataset.unavailable = String(!mayTake());
    take.title =
      preview?.currentStep === undefined
        ? 'Play the graphic in Preview first'
        : currentStep === preview.currentStep && !form?.changed()
          ? 'Program is already on this step and no fields have changed'
          : 'Send the previewed step and edited fields to Program';
  }
  if (Object.keys(schema?.properties ?? {}).length) {
    const fields = panel('Data');
    const fieldHost = element('div');
    fieldHost.className = 'preview-data-form';
    form = dataFields(fieldHost, schema, data);
    fields.append(fieldHost);
    for (const { deck, buttons } of transports)
      (dock ? buttons : fields).append(deckUpdateButton(deck, deck, form));
    if (dock && preview) {
      const fieldEdited = () => {
        if (!singleDockWorkflow() || !take || take.dataset.unavailable === String(!mayTake()))
          return;
        refreshTake();
        refreshStatus();
      };
      fieldHost.addEventListener('input', fieldEdited);
      fieldHost.addEventListener('change', fieldEdited);
    }
  }

  // A rehearsal can be on the same step as Program. Advancing with Next
  // in that case would advance the live graphic or take it off air.
  if (dock && preview) {
    take = deckButton(programDeck, 'Take to Program', () => {
      if (!mayTake()) return;
      const values = form?.read(true) ?? {};
      const goto = preview.currentStep;
      if (!Object.keys(values).length) {
        if (goto !== currentStep) programDeck.run({ kind: 'play', goto });
      } else if (goto === currentStep) {
        programDeck.run({ kind: 'update', data: values }, form);
      } else {
        programDeck.run({ kind: 'take', goto, data: values }, form);
      }
    });
    take.id = 'dock-program-take';
  }
  return () => {
    for (const { refresh } of transports) refresh();
    form?.refresh(data);
    if (take && singleDockWorkflow()) {
      if (!dockTransport.contains(take)) dockTransport.append(take);
      refreshTake();
    } else take?.remove();
  };
}

function mountCustomActions(actions) {
  if (!actions.length) return;
  const group = panel('Custom actions');
  const choice = selectField('Action', {
    enum: actions.map((action) => action.id),
    gddOptions: {
      labels: Object.fromEntries(actions.map((action) => [action.id, action.name || action.id])),
    },
  });
  const fieldsHost = element('div');
  fieldsHost.className = 'preview-data-form';
  let form;
  function showFields(selection = {}) {
    const schema = actions.find((item) => item.id === choice.select.value)?.schema;
    const values = { ...dataFromSchemaDefaults(schema), ...selection };
    const resolved = { ...schema, properties: propertiesFor(schema, values) };
    form = dataFields(
      fieldsHost,
      resolved,
      { ...dataFromSchemaDefaults(resolved), ...selection },
      (slotId) => showFields({ slotId }),
    );
  }
  choice.select.addEventListener('change', () => showFields());
  group.append(choice.field, fieldsHost);
  for (const deck of decks())
    appendAction(group, deck, () =>
      deck.run({ kind: 'action', actionId: choice.select.value, payload: form.read(false) }, form),
    );
  showFields();
}

function mountNativeDeckControls(kind, copy) {
  const local = kind === 'preview';
  const graphic = local ? copy?.player : copy;
  const name = graphic?.manifest.name || (local ? 'Select a template' : 'Program');
  const group = panel(`${local ? 'Preview' : 'Program'} · ${name}`);
  group.className = 'dock-native-deck';
  group.dataset.deck = kind;
  if (!graphic) {
    group.append(element('p', 'Click a template to rehearse it here.'));
    return { refresh: () => {} };
  }
  const sameCopy = () => (local ? preview === copy : player === copy);
  const deck = {
    step: () => (local ? copy.currentStep : currentStep),
    values: (form) => form.read(!local),
    run: (command, form) => {
      if (!sameCopy()) return;
      if (local) void sendPreviewCommand(command);
      else void sendCommand(command, form);
    },
  };
  const identity = local ? previewDeck : programDeck;
  const transport = deckRow(identity);
  const back = deckButton(identity, '⏮ Back', () => deck.run({ kind: 'play', delta: -1 }));
  const next = deckButton(identity, 'Take In ▶', () => deck.run({ kind: 'play', delta: 1 }));
  transport.append(
    back,
    next,
    deckButton(identity, 'Take Out', () => deck.run({ kind: 'stop' })),
  );
  dockTransport.append(transport);
  const fieldHost = element('div');
  fieldHost.className = 'preview-data-form dock-native-data';
  const form = dataFields(fieldHost, graphic.manifest.schema, local ? copy.data : data);
  group.append(fieldHost);
  if (Object.keys(graphic.manifest.schema?.properties ?? {}).length)
    transport.append(deckUpdateButton(identity, deck, form));
  let take;
  if (local) {
    take = deckButton(programDeck, 'Take to Program', () => {
      if (sameCopy()) void takeNativeTemplate(form);
    });
    take.id = 'dock-program-take';
    take.dataset.templateTake = 'true';
  }
  const actions = graphic.manifest.customActions ?? [];
  if (actions.length) {
    const choice = selectField('Action', {
      enum: actions.map((action) => action.id),
      gddOptions: {
        labels: Object.fromEntries(actions.map((action) => [action.id, action.name || action.id])),
      },
    });
    const actionHost = element('div');
    let actionForm;
    function showFields(selection = {}) {
      const schema = actions.find((action) => action.id === choice.select.value)?.schema;
      const values = { ...dataFromSchemaDefaults(schema), ...selection };
      const resolved = { ...schema, properties: propertiesFor(schema, values) };
      actionForm = dataFields(
        actionHost,
        resolved,
        { ...dataFromSchemaDefaults(resolved), ...selection },
        (slotId) => showFields({ slotId }),
      );
    }
    choice.select.addEventListener('change', () => showFields());
    const actionFields = element('div');
    actionFields.className = 'dock-native-action-fields';
    actionFields.dataset.deck = kind;
    actionFields.append(choice.field, actionHost);
    appendAction(actionFields, identity, () =>
      deck.run(
        { kind: 'action', actionId: choice.select.value, payload: actionForm.read(false) },
        actionForm,
      ),
    );
    group.append(actionFields);
    showFields();
  }
  return {
    take,
    refresh() {
      back.dataset.unavailable = String(deck.step() === undefined);
      next.textContent = deck.step() === undefined ? 'Take In ▶' : 'Next ⏭';
      if (take) take.dataset.unavailable = String(!nativeCandidateReady());
      form.refresh(local ? copy.data : data);
    },
  };
}

function mountNativeDockControls() {
  const previewControls = mountNativeDeckControls('preview', preview);
  const programControls = mountNativeDeckControls('program', player);
  if (previewControls.take) dockTransport.append(previewControls.take);
  mountNativeDockTemplates();
  return () => {
    previewControls.refresh();
    programControls.refresh();
  };
}

function clearOperatorControls() {
  clearDockTemplates();
  deckRows.clear();
  dockTransport.replaceChildren();
  operatorFields.replaceChildren();
  refreshForms = () => {};
}

function mountControls() {
  clearOperatorControls();
  if (!canControl && !independentPreview()) return;
  if (dockInventory && dock && canControl) {
    refreshForms = mountNativeDockControls();
    return;
  }
  const { schema, customActions = [] } = player.manifest;
  const actions = new Map(customActions.map((action) => [action.id, action]));
  const lanes = schema?.properties?.slots?.properties ?? {};
  const coordinated = actions.has('transition.take') && Object.keys(lanes).length > 0;
  refreshForms = coordinated ? mountLaneControls(lanes, actions) : mountSingleControls(schema);
  const laneActions = ['transition.take', 'transition.patch', 'transition.out'];
  mountCustomActions(
    customActions.filter((action) => !coordinated || !laneActions.includes(action.id)),
  );
}

/** Runs one command on a copy of the graphic and returns what it changes in that copy's controls. */
async function runCommandOn(copy, command, options) {
  switch (command.kind) {
    case 'play': {
      const result = await copy.play({
        ...options,
        ...(command.goto === undefined ? { delta: command.delta ?? 1 } : { goto: command.goto }),
      });
      return { currentStep: result?.currentStep };
    }
    case 'stop':
      await copy.stop(options);
      return { currentStep: undefined };
    case 'update':
      await copy.update(command.data, options);
      return { data: command.data };
    case 'action':
      await copy.action(command.actionId, command.payload, options);
      return {};
    default:
      throw new Error('Unsupported shared playout command.');
  }
}

async function runGraphicCommand(command, options, currentPublication) {
  const change = await runCommandOn(player, command, options);
  if (currentPublication !== announcedPublicationId) return;
  if ('currentStep' in change) currentStep = change.currentStep;
  if (change.data) data = { ...data, ...change.data };
}

/** Runs a Preview button's command on this page's own copy only. */
async function sendPreviewCommand(command) {
  const copy = preview;
  if (!copy || copy.busy || templateTake) return;
  copy.busy = true;
  showError();
  refreshStatus();
  try {
    const change = await runCommandOn(copy.player, command, {});
    if ('currentStep' in change) {
      copy.currentStep = change.currentStep;
      // The initial plain-set candidate can be rehearsed with Preview Take In
      // without clicking its already selected card first.
      if (
        copy.templateId &&
        copy.currentStep !== undefined &&
        copy.templateId === dockInventory?.activeTemplateId
      )
        copy.prepared = true;
    }
    if (change.data) copy.data = { ...copy.data, ...change.data };
  } catch (error) {
    if (preview === copy)
      showError(`Preview: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    copy.busy = false;
    if (preview === copy) {
      refreshForms();
      refreshStatus();
    }
  }
}

/** Mounts the dock's preview copy, loaded and off air. A fault here leaves the shared controls working. */
async function mountPreviewCopy(manifestUrl) {
  const abort = new AbortController();
  mounting = abort;
  try {
    const copy = await mountOGrafGraphic({
      container: previewStage,
      manifestUrl,
      signal: abort.signal,
    });
    return { player: copy, currentStep: undefined, busy: false };
  } catch (error) {
    previewStage.replaceChildren();
    if (!abort.signal.aborted)
      showError(`Preview: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  } finally {
    if (mounting === abort) mounting = undefined;
  }
}

async function applyEntry(entry, replay) {
  const currentPublication = publicationId;
  const { command, revision } = entry;
  if (!activePreview() || currentPublication !== announcedPublicationId) return;
  if (entry.revision < announcedManifestRevision) return;
  if (entry.publicationId !== undefined && entry.publicationId !== currentPublication) return;
  if (revision <= appliedRevision) return;
  if (revision !== appliedRevision + 1) throw new Error('The shared command history has a gap.');
  try {
    await runGraphicCommand(command, replay ? { skipAnimation: true } : {}, currentPublication);
  } catch (error) {
    if (replay && revision === 1 && command.kind === 'play') throw error;
    // An accepted command may fail on this renderer. Preserve its place in the
    // session sequence so reconnect does not run the same command twice.
    if (currentPublication === announcedPublicationId)
      showError(`Revision ${revision}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (currentPublication === announcedPublicationId) appliedRevision = revision;
}

function feedTargetsActiveState(target) {
  if (target.kind === 'graphic') return true;
  const slot = player.element?.getPlayoutSnapshot?.()?.slots?.[target.slotId];
  const active = slot?.incoming ?? (slot?.transition ? null : slot?.current);
  return active?.stateId === target.stateId;
}

async function applyFeed(entry, replay) {
  const { publicationId: targetPublication, sequence, target, data } = entry;
  if (!activePreview() || targetPublication !== publicationId || sequence <= appliedFeedSequence)
    return;
  try {
    if (!feedTargetsActiveState(target)) return;
    const command =
      target.kind === 'graphic'
        ? { kind: 'update', data }
        : {
            kind: 'action',
            actionId: 'transition.patch',
            payload: { slotId: target.slotId, stateId: target.stateId, data },
          };
    await runGraphicCommand(command, replay ? { skipAnimation: true } : {}, targetPublication);
  } catch (error) {
    if (targetPublication === announcedPublicationId)
      showError(`Live data: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (targetPublication === announcedPublicationId) appliedFeedSequence = sequence;
  }
}

async function discardPlayer(expectedPublication, keepPreview = false) {
  synchronized = false;
  const previous = player;
  const previousPreview = keepPreview ? undefined : preview;
  player = undefined;
  if (!keepPreview) {
    preview = undefined;
    cancelNativeCue();
  }
  publicationId = undefined;
  manifestLocation = undefined;
  clearOperatorControls();
  currentStep = undefined;
  appliedRevision = 0;
  appliedFeedSequence = 0;
  serverRevision = 0;
  title.textContent = 'OGraf Live Preview';
  fitStage();
  refreshStatus();
  try {
    await previous?.dispose();
  } catch (error) {
    if (expectedPublication === announcedPublicationId) showError(error);
  } finally {
    stage.replaceChildren();
    await previousPreview?.player.dispose().catch((error) => {
      if (expectedPublication === announcedPublicationId) showError(error);
    });
    if (!keepPreview) previewStage.replaceChildren();
  }
}

function matchesSnapshot(snapshot) {
  return (
    snapshot.publicationId === announcedPublicationId &&
    snapshot.manifestUrl === announcedManifestLocation &&
    (snapshot.manifestRevision ?? 1) === announcedManifestRevision
  );
}

/** Stage a full replacement beside the retained output, including its current-package replay. */
async function stageProgramReplacement(snapshot) {
  const host = element('div');
  host.className = 'dock-staged-copy';
  stage.append(host);
  const abort = new AbortController();
  mounting = abort;
  let next;
  let adopted = false;
  try {
    next = await mountOGrafGraphic({
      container: host,
      manifestUrl: snapshot.manifestUrl,
      signal: abort.signal,
    });
    let nextData = dataFromSchemaDefaults(next.manifest.schema) ?? {};
    let step;
    let revision = (snapshot.manifestRevision ?? 1) - 1;
    for (const entry of snapshot.commands) {
      if (!matchesSnapshot(snapshot) || abort.signal.aborted) return false;
      if (entry.revision <= revision) continue;
      if (entry.revision !== revision + 1) throw new Error('The shared command history has a gap.');
      const change = await runCommandOn(next, entry.command, { skipAnimation: true });
      if ('currentStep' in change) step = change.currentStep;
      if (change.data) nextData = { ...nextData, ...change.data };
      revision = entry.revision;
    }
    if (revision < snapshot.revision) throw new Error('The shared session snapshot is incomplete.');
    let feedSequence = 0;
    for (const feed of snapshot.feeds ?? []) {
      if (!matchesSnapshot(snapshot) || abort.signal.aborted) return false;
      if (feed.target.kind === 'graphic') {
        await next.update(feed.data, { skipAnimation: true });
        nextData = { ...nextData, ...feed.data };
      } else {
        const slot = next.element.getPlayoutSnapshot?.()?.slots?.[feed.target.slotId];
        if ((slot?.incoming ?? slot?.current)?.stateId === feed.target.stateId)
          await next.action(
            'transition.patch',
            { slotId: feed.target.slotId, stateId: feed.target.stateId, data: feed.data },
            { skipAnimation: true },
          );
      }
      feedSequence = Math.max(feedSequence, feed.sequence);
    }
    await waitForGraphicImages(next, abort.signal);
    if (!matchesSnapshot(snapshot) || abort.signal.aborted) return false;
    const previous = player;
    player = next;
    publicationId = snapshot.publicationId;
    manifestLocation = snapshot.manifestUrl;
    manifestRevision = snapshot.manifestRevision ?? 1;
    data = nextData;
    currentStep = step;
    appliedRevision = revision;
    appliedFeedSequence = feedSequence;
    serverRevision = snapshot.revision;
    title.textContent = player.manifest.name || 'OGraf Live Preview';
    host.className = 'dock-program-copy';
    stage.replaceChildren(host);
    adopted = true;
    await previous?.dispose().catch(showError);
    fitStage();
    return true;
  } finally {
    if (mounting === abort) mounting = undefined;
    if (!adopted) {
      await next?.dispose().catch(() => undefined);
      host.remove();
    }
  }
}

async function applySnapshot(snapshot) {
  const nextPublication = snapshot.publicationId;
  const nextVersion = snapshot.syncVersion ?? 0;
  if (nextPublication !== announcedPublicationId) return false;
  if (!matchesSnapshot(snapshot)) return false;
  if (nextPublication === publicationId && nextVersion < syncVersion) return false;
  const wasIndependent = independentPreview();
  const nextSync = snapshot.syncViewers !== false;
  const nextIndependent = !snapshot.canControl && !nextSync;
  // A newer independent version after reconnect also crossed a Sync boundary.
  const restoreShared = wasIndependent && (!nextIndependent || nextVersion > syncVersion);
  const nextInventory = readDockInventory(snapshot);
  const sameCatalog = Boolean(nextInventory) && nextInventory.id === dockInventory?.id;
  // Studio can replace the catalog of an open set while Program stays on its package.
  const catalogChanged = nextInventory?.id !== dockInventory?.id;
  const preservePreview = sameCatalog && preview?.catalogId === nextInventory.id;
  const retainProgram =
    Boolean(player) &&
    nextPublication !== null &&
    (manifestLocation !== snapshot.manifestUrl ||
      manifestRevision !== (snapshot.manifestRevision ?? 1));
  const remount =
    publicationId !== nextPublication ||
    (nextPublication !== null && !player) ||
    restoreShared ||
    retainProgram;
  const rebuildControls =
    remount ||
    catalogChanged ||
    canControl !== snapshot.canControl ||
    wasIndependent !== nextIndependent;
  canControl = snapshot.canControl;
  if (!sameCatalog) {
    cancelNativeCue();
    selectedTemplateId = nextInventory?.activeTemplateId;
  }
  dockInventory = nextInventory;
  syncViewers = nextSync;
  syncVersion = nextVersion;
  if (modeRequest?.version <= syncVersion) modeRequest = undefined;
  try {
    if (remount) {
      if (failedPublicationId === nextPublication || restoreShared) showError();
      failedPublicationId = undefined;
      if (retainProgram) {
        if (!(await stageProgramReplacement(snapshot))) return false;
        if (!preservePreview) {
          const previous = preview;
          preview = undefined;
          await disposePreview(previous);
          previewStage.replaceChildren();
        }
      } else {
        await discardPlayer(nextPublication, preservePreview);
        if (!matchesSnapshot(snapshot)) return false;
        if (nextPublication === null) {
          publicationId = null;
          return true;
        }
        const abort = new AbortController();
        mounting = abort;
        try {
          const next = await mountOGrafGraphic({
            container: stage,
            manifestUrl: snapshot.manifestUrl,
            signal: abort.signal,
          });
          if (!matchesSnapshot(snapshot)) {
            await next.dispose().catch(() => undefined);
            return false;
          }
          player = next;
          manifestLocation = snapshot.manifestUrl;
          manifestRevision = snapshot.manifestRevision ?? 1;
          fitStage();
        } catch (error) {
          if (abort.signal.aborted) return false;
          throw error;
        } finally {
          mounting = undefined;
        }
        publicationId = nextPublication;
        appliedRevision = (snapshot.manifestRevision ?? 1) - 1;
        data = dataFromSchemaDefaults(player.manifest.schema) ?? {};
        title.textContent = player.manifest.name || 'OGraf Live Preview';
      }
    } else if (catalogChanged && preview) {
      // The rehearsed copy came from the replaced catalog.
      const previous = preview;
      preview = undefined;
      await disposePreview(previous);
      previewStage.replaceChildren();
      if (!matchesSnapshot(snapshot)) return false;
    }
    if (nextPublication === null) return true;
    if (!nextIndependent || remount) {
      serverRevision = Math.max(serverRevision, snapshot.revision);
      for (const entry of snapshot.commands) await applyEntry(entry, true);
      if (nextPublication === announcedPublicationId && appliedRevision < snapshot.revision)
        throw new Error('The shared session snapshot is incomplete.');
      for (const entry of snapshot.feeds ?? []) await applyFeed(entry, true);
    }
    if (!matchesSnapshot(snapshot)) return false;
    if ((remount || catalogChanged) && dock && canControl && !preservePreview) {
      preview = await mountPreviewCopy(snapshot.manifestUrl);
      if (preview && dockInventory) {
        Object.assign(preview, {
          catalogId: dockInventory.id,
          templateId: dockInventory.activeTemplateId,
          data: dataFromSchemaDefaults(preview.player.manifest.schema) ?? {},
          prepared: false,
        });
      }
      fitStage();
      if (!matchesSnapshot(snapshot)) return false;
    }
    if (rebuildControls) mountControls();
    refreshForms();
    refreshStatus();
    return true;
  } catch (error) {
    if (!matchesSnapshot(snapshot)) return false;
    if (remount && nextPublication !== null) {
      failedPublicationId = nextPublication;
      if (!retainProgram) await discardPlayer(nextPublication);
    }
    throw error;
  }
}

async function recoverSnapshot(expectedPublication) {
  const snapshot = await requestState();
  if (snapshot.publicationId === expectedPublication) await applySnapshot(snapshot);
}

function enqueue(operation, expectedPublication = announcedPublicationId) {
  eventQueue = eventQueue
    .then(() => {
      if (expectedPublication === announcedPublicationId) return operation();
    })
    .catch((error) => {
      if (expectedPublication !== announcedPublicationId) return;
      synchronized = false;
      showError(error);
      refreshStatus();
    });
}

function start() {
  const eventSource = new EventSource('./events');
  let connection = 0;
  viewerSync.addEventListener('change', () => void setViewerSync(viewerSync.checked));
  const synchronize = async (snapshot, currentConnection) => {
    if (!(await applySnapshot(snapshot))) return;
    synchronized = currentConnection === connection && eventSource.readyState === EventSource.OPEN;
    refreshStatus();
  };
  retryPreview.addEventListener('click', () => {
    const currentPublication = announcedPublicationId;
    if (!currentPublication || currentPublication !== failedPublicationId || retrying) return;
    const currentConnection = connection;
    const retry = { abort: new AbortController() };
    retrying = retry;
    showError();
    refreshStatus();
    enqueue(async () => {
      try {
        if (failedPublicationId !== currentPublication) return;
        const snapshot = await requestState(retry.abort.signal);
        if (snapshot.publicationId === currentPublication)
          await synchronize(snapshot, currentConnection);
      } finally {
        if (retrying === retry) {
          retrying = undefined;
          refreshStatus();
        }
      }
    }, currentPublication);
  });
  eventSource.addEventListener('error', () => {
    connection++;
    synchronized = false;
    refreshStatus();
    if (eventSource.readyState === EventSource.CLOSED)
      void requestState().catch((error) => {
        status.textContent = 'Could not connect';
        showError(error);
      });
  });
  eventSource.addEventListener('snapshot', (event) => {
    const currentConnection = connection;
    let snapshot;
    try {
      snapshot = JSON.parse(event.data);
    } catch {
      showError('Could not read the shared session snapshot.');
      return;
    }
    const baseline = snapshot.manifestRevision ?? 1;
    if (snapshot.publicationId === announcedPublicationId && baseline < announcedManifestRevision)
      return;
    announcedDockCatalogId = snapshot.dockTemplates?.id;
    if (
      snapshot.publicationId !== announcedPublicationId ||
      snapshot.manifestUrl !== announcedManifestLocation ||
      baseline !== announcedManifestRevision
    ) {
      announcedPublicationId = snapshot.publicationId;
      announcedManifestLocation = snapshot.manifestUrl;
      announcedManifestRevision = baseline;
      synchronized = false;
      sending?.abort.abort();
      sending = undefined;
      retrying?.abort.abort();
      retrying = undefined;
      failedPublicationId = undefined;
      mounting?.abort();
      if (snapshot.dockTemplates?.id !== dockInventory?.id) cancelNativeCue();
      showError();
      refreshStatus();
    }
    enqueue(() => synchronize(snapshot, currentConnection), snapshot.publicationId);
  });
  eventSource.addEventListener('command', (event) => {
    enqueue(async () => {
      const entry = JSON.parse(event.data);
      if (
        independentPreview() ||
        !activePreview() ||
        entry.revision < announcedManifestRevision ||
        entry.publicationId !== publicationId ||
        entry.publicationId !== announcedPublicationId
      )
        return;
      serverRevision = Math.max(serverRevision, entry.revision);
      refreshStatus();
      if (entry.revision > appliedRevision + 1) await recoverSnapshot(entry.publicationId);
      if (!independentPreview()) await applyEntry(entry, false);
      if (entry.publicationId !== announcedPublicationId) return;
      refreshForms();
      refreshStatus();
    });
  });
  eventSource.addEventListener('feed', (event) => {
    enqueue(async () => {
      if (independentPreview()) return;
      const entry = JSON.parse(event.data);
      await applyFeed(entry, false);
      if (entry.publicationId !== announcedPublicationId) return;
      refreshForms();
      refreshStatus();
    });
  });
  eventSource.addEventListener('input', (event) => {
    enqueue(() => sharedInput.receive(JSON.parse(event.data)));
  });
}

if (dock) {
  let savedWorkflow;
  try {
    savedWorkflow = window.localStorage.getItem('ograf-dock-workflow');
  } catch {
    // Browser docks with storage disabled use the default and can still switch views.
  }
  showDockWorkflow(savedWorkflow);
  dockWorkflow.addEventListener('change', () => {
    if (!canControl) return;
    showDockWorkflow(dockWorkflow.value);
    try {
      window.localStorage.setItem('ograf-dock-workflow', dockWorkflow.value);
    } catch {
      // The current dock can still use the selected view.
    }
  });
  installDockTemplateLayout();
  if (typeof ResizeObserver === 'function') {
    const monitorResize = new ResizeObserver(() => {
      fitStage();
      placeSharedPointer();
    });
    // Resizing Templates can change only Preview's width while Program is hidden.
    monitorResize.observe(previewStage);
    monitorResize.observe(stage);
  }
}
installPopup();
start();
