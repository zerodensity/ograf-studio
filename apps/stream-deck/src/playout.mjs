import { randomUUID } from 'node:crypto';

export const defaultStudioPort = 4318;

const commands = {
  next: { kind: 'play', delta: 1 },
  previous: { kind: 'play', delta: -1 },
  out: { kind: 'stop' },
};

const transitionActions = {
  'take-template': 'transition.take',
  'take-lane-out': 'transition.out',
};

async function readPublication(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Set the Studio port to a number from 1 to 65535.');
  }
  const origin = `http://127.0.0.1:${port}`;
  const api = `${origin}/api/shared-playout`;
  const options = { signal: AbortSignal.timeout(4000), redirect: 'error', cache: 'no-store' };

  let stateResponse;
  try {
    stateResponse = await fetch(`${api}/state`, options);
  } catch {
    throw new Error(`Cannot reach OGraf Studio on port ${port}.`);
  }
  if (stateResponse.status === 503) throw new Error('Shared Live is disabled in OGraf Studio.');
  if (!stateResponse.ok)
    throw new Error(`Studio state request failed (HTTP ${stateResponse.status}).`);
  const { publicationId, revision, manifestUrl } = await stateResponse.json();
  if (!publicationId || !manifestUrl)
    throw new Error('Open a graphic in Studio to publish Shared Live.');
  if (
    typeof publicationId !== 'string' ||
    typeof manifestUrl !== 'string' ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new Error('Studio returned an invalid playout state.');
  }

  const manifestAddress = new URL(manifestUrl, origin);
  if (
    manifestAddress.origin !== origin ||
    !manifestAddress.pathname.startsWith('/api/shared-playout/packages/')
  ) {
    throw new Error('Studio returned an invalid Shared Live manifest URL.');
  }
  const manifestResponse = await fetch(manifestAddress, options);
  if (!manifestResponse.ok) throw new Error('Could not read the published graphic manifest.');
  const manifest = await manifestResponse.json();
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Studio returned an invalid Shared Live manifest.');
  return { api, options, publicationId, revision, manifest };
}

function exposesAction(manifest, id) {
  return (
    Array.isArray(manifest.customActions) &&
    manifest.customActions.some((action) => action?.id === id)
  );
}

function publishedLanes(manifest) {
  const properties = manifest.schema?.properties?.slots?.properties;
  return properties && typeof properties === 'object' && !Array.isArray(properties)
    ? Object.entries(properties)
    : [];
}

function coordinated(manifest) {
  return (
    Boolean(manifest.v_ografTransitionLogic) ||
    (publishedLanes(manifest).length > 0 &&
      Object.values(transitionActions).some((id) => exposesAction(manifest, id)))
  );
}

function displayLabel(value, fallback) {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function transitionTargets(manifest) {
  if (!coordinated(manifest)) throw new Error('Publish a Transition Logic template set in Studio.');
  if (typeof manifest.id !== 'string' || !manifest.id)
    throw new Error('The published template set has no graphic ID.');

  return {
    graphicId: manifest.id,
    graphicName: displayLabel(manifest.name, manifest.id),
    lanes: publishedLanes(manifest)
      .filter(([id, schema]) => id && schema?.type === 'object')
      .map(([id, schema]) => {
        const state = schema.properties?.stateId;
        const ids = Array.isArray(state?.enum) ? state.enum : [];
        const labels = state?.gddOptions?.labels;
        return {
          id,
          label: displayLabel(schema.title, id),
          templates: [...new Set(ids)]
            .filter((stateId) => typeof stateId === 'string' && stateId !== '')
            .map((stateId) => ({
              id: stateId,
              label: displayLabel(
                labels && Object.hasOwn(labels, stateId) ? labels[stateId] : undefined,
                stateId,
              ),
            })),
        };
      }),
  };
}

export async function loadTransitionTargets(port = defaultStudioPort) {
  return transitionTargets((await readPublication(port)).manifest);
}

function commandFor(manifest, action, settings) {
  if (Object.hasOwn(commands, action)) {
    if (coordinated(manifest))
      throw new Error('These keys require a single graphic. Use Take Template or Take Lane Out.');
    return commands[action];
  }
  if (!Object.hasOwn(transitionActions, action))
    throw new Error('Unknown OGraf Studio Stream Deck action.');

  const { graphicId, lanes } = transitionTargets(manifest);
  const actionId = transitionActions[action];
  if (!exposesAction(manifest, actionId))
    throw new Error('The published template set does not expose this transition action.');
  if (settings?.graphicId !== graphicId)
    throw new Error(
      'Select a target for the current template set in the Stream Deck key settings.',
    );
  const lane = lanes.find(({ id }) => id === settings.slotId);
  if (!lane) throw new Error('Select a lane available in the current template set.');
  const payload = { slotId: lane.id };
  if (action === 'take-template') {
    const template = lane.templates.find(({ id }) => id === settings.stateId);
    if (!template) throw new Error('Select a template available in the chosen lane.');
    payload.stateId = template.id;
  }
  return { kind: 'action', actionId, payload };
}

export async function runTransport(action, port = defaultStudioPort, settings) {
  const { api, options, publicationId, revision, manifest } = await readPublication(port);
  const command = commandFor(manifest, action, settings);
  let response;
  try {
    response = await fetch(`${api}/command`, {
      ...options,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicationId,
        expectedRevision: revision,
        requestId: randomUUID(),
        command,
      }),
    });
  } catch {
    throw new Error('Studio did not confirm the cue. Check the output before pressing again.');
  }
  if (response.status === 409) {
    const { message, error } = await response.json();
    throw new Error(
      message ?? error ?? 'Studio rejected the cue. Check the current graphic and try again.',
    );
  }
  if (!response.ok) throw new Error(`Studio rejected the cue (HTTP ${response.status}).`);
  const receipt = await response.json();
  if (receipt.revision !== revision + 1) throw new Error('Studio returned an invalid cue receipt.');
}
