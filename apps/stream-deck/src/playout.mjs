import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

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

const apiPath = '/api/shared-playout';
const packagePath = `${apiPath}/packages/`;
const requestTimeout = 4000;
const reconnectDelay = 500;
const maxReconnectDelay = 5000;
const snapshotIdleTimeout = 35_000;
// Studio bounds its command journal and feeds at 512 KiB each.
const maxEventLength = 2 * 1024 * 1024;
const fetchOptions = { redirect: 'error', cache: 'no-store' };
// These match the PNGs Studio generates for the OBS dock.
const dockThumbnailPath = /^assets\/dock-thumbnails\/[a-z0-9][a-z0-9_-]*\.png$/i;
const maxThumbnailBytes = 256 * 1024;
const maxThumbnailDimension = 320;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function studioOrigin(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Set the Studio port to a number from 1 to 65535.');
  }
  return `http://127.0.0.1:${port}`;
}

function publicationFromState(state, origin) {
  const { publicationId, revision, manifestUrl } = state;
  if (!publicationId || !manifestUrl) return undefined;
  if (
    typeof publicationId !== 'string' ||
    typeof manifestUrl !== 'string' ||
    !Number.isSafeInteger(revision) ||
    revision < 1
  ) {
    throw new Error('Studio returned an invalid playout state.');
  }

  const manifestAddress = new URL(manifestUrl, origin);
  if (manifestAddress.origin !== origin || !manifestAddress.pathname.startsWith(packagePath)) {
    throw new Error('Studio returned an invalid Shared Live manifest URL.');
  }

  return { publicationId, revision, manifestUrl: manifestAddress.href };
}

async function readManifest(manifestUrl, signal) {
  const manifestResponse = await fetch(manifestUrl, { ...fetchOptions, signal });
  if (!manifestResponse.ok) throw new Error('Could not read the published graphic manifest.');
  const manifest = await manifestResponse.json();
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
    throw new Error('Studio returned an invalid Shared Live manifest.');
  return manifest;
}

async function readPublication(port) {
  const origin = studioOrigin(port);
  const api = `${origin}${apiPath}`;
  const signal = AbortSignal.timeout(requestTimeout);
  const options = { ...fetchOptions, signal };

  let stateResponse;
  try {
    stateResponse = await fetch(`${api}/state`, options);
  } catch {
    throw new Error(`Cannot reach OGraf Studio on port ${port}.`);
  }
  if (stateResponse.status === 503) throw new Error('Shared Live is disabled in OGraf Studio.');
  if (!stateResponse.ok)
    throw new Error(`Studio state request failed (HTTP ${stateResponse.status}).`);
  const publication = publicationFromState(await stateResponse.json(), origin);
  if (!publication) throw new Error('Open a graphic in Studio to publish Shared Live.');
  return {
    api,
    options,
    ...publication,
    manifest: await readManifest(publication.manifestUrl, signal),
  };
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

function publishedThumbnails(manifest, manifestUrl) {
  const thumbnails = new Map();
  const discovery = manifest.v_ografDiscovery;
  const states =
    discovery?.kind === 'package' && discovery.version === 1 && discovery.catalog?.states;
  const paths = manifest.v_ografDockThumbnails;
  if (
    !manifestUrl ||
    !Array.isArray(states) ||
    !paths ||
    typeof paths !== 'object' ||
    Array.isArray(paths)
  )
    return thumbnails;

  for (const state of states) {
    const { id, slotId, templateId } = state ?? {};
    if (
      typeof id !== 'string' ||
      typeof slotId !== 'string' ||
      typeof templateId !== 'string' ||
      !Object.hasOwn(paths, templateId)
    ) {
      continue;
    }
    const path = paths[templateId];
    if (typeof path !== 'string' || !dockThumbnailPath.test(path)) continue;
    thumbnails.set(JSON.stringify([slotId, id]), new URL(path, manifestUrl).href);
  }
  return thumbnails;
}

function transitionTargets(manifest, manifestUrl) {
  if (!coordinated(manifest)) throw new Error('Publish a Transition Logic template set in Studio.');
  if (typeof manifest.id !== 'string' || !manifest.id)
    throw new Error('The published template set has no graphic ID.');

  const thumbnails = publishedThumbnails(manifest, manifestUrl);
  return {
    graphicId: manifest.id,
    graphicName: displayLabel(manifest.name, manifest.id),
    lanes: publishedLanes(manifest)
      .filter(([id, schema]) => id && schema?.type === 'object')
      .map(([id, schema]) => {
        const state = schema.properties?.stateId;
        const ids = Array.isArray(state?.enum) ? state.enum : [];
        const labels = state?.gddOptions?.labels;
        const templates = [...new Set(ids)]
          .filter((stateId) => typeof stateId === 'string' && stateId !== '')
          .map((stateId) => {
            const thumbnailUrl = thumbnails.get(JSON.stringify([id, stateId]));
            return {
              id: stateId,
              label: displayLabel(
                labels && Object.hasOwn(labels, stateId) ? labels[stateId] : undefined,
                stateId,
              ),
              ...(thumbnailUrl ? { thumbnailUrl } : {}),
            };
          });
        // A lane preview represents every state, including multiple presets of the same template.
        const thumbnailUrl = templates[0]?.thumbnailUrl;
        return {
          id,
          label: displayLabel(schema.title, id),
          templates,
          ...(thumbnailUrl && templates.every((template) => template.thumbnailUrl === thumbnailUrl)
            ? { thumbnailUrl }
            : {}),
        };
      }),
  };
}

export async function loadTransitionTargets(port = defaultStudioPort) {
  const { publicationId, manifestUrl, manifest } = await readPublication(port);
  return { publicationId, manifestUrl, ...transitionTargets(manifest, manifestUrl) };
}

export async function loadThumbnailImage(manifestUrl, thumbnailUrl, signal) {
  const manifest = new URL(manifestUrl);
  const image = new URL(thumbnailUrl);
  const directory = new URL('.', manifest).pathname;
  if (
    manifest.protocol !== 'http:' ||
    manifest.hostname !== '127.0.0.1' ||
    manifest.username ||
    manifest.password ||
    manifest.search ||
    manifest.hash ||
    !manifest.pathname.startsWith(packagePath) ||
    !/^[a-z0-9_-]+\/[^/]+\.ograf\.json$/i.test(manifest.pathname.slice(packagePath.length)) ||
    image.origin !== manifest.origin ||
    image.username ||
    image.password ||
    image.search ||
    image.hash ||
    !image.pathname.startsWith(directory) ||
    !dockThumbnailPath.test(image.pathname.slice(directory.length))
  ) {
    throw new Error('The Stream Deck thumbnail must be a PNG in the published graphic package.');
  }

  const timeout = AbortSignal.timeout(requestTimeout);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  requestSignal.throwIfAborted();
  const response = await fetch(image, { ...fetchOptions, signal: requestSignal });
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const length = response.headers.get('content-length');
  if (
    response.status !== 200 ||
    contentType !== 'image/png' ||
    !response.body ||
    (length !== null && (!/^\d+$/.test(length) || Number(length) > maxThumbnailBytes))
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error('The published thumbnail must be a PNG no larger than 256 KiB.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxThumbnailBytes) throw new Error('The published thumbnail exceeds 256 KiB.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }

  const png = Buffer.concat(chunks, bytes);
  if (
    bytes < 33 ||
    !png.subarray(0, 8).equals(pngSignature) ||
    png.readUInt32BE(8) !== 13 ||
    png.toString('ascii', 12, 16) !== 'IHDR'
  ) {
    throw new Error('The published thumbnail is not a PNG.');
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (!width || !height || width > maxThumbnailDimension || height > maxThumbnailDimension)
    throw new Error('The published thumbnail has invalid PNG dimensions.');
  requestSignal.throwIfAborted();
  return `data:image/png;base64,${png.toString('base64')}`;
}

function snapshotJson(event) {
  const lines = event.split(/\r?\n/);
  if (!lines.includes('event: snapshot')) return undefined;
  return lines
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice('data: '.length))
    .join('\n');
}

async function readSnapshotStream(origin, signal, onSnapshot) {
  const connection = new AbortController();
  const connectionSignal = AbortSignal.any([signal, connection.signal]);
  let idle;
  function expectActivity(timeout) {
    clearTimeout(idle);
    idle = setTimeout(() => connection.abort(), timeout);
    idle.unref();
  }

  try {
    expectActivity(requestTimeout);
    const response = await fetch(`${origin}${apiPath}/events`, {
      ...fetchOptions,
      headers: { Accept: 'text/event-stream' },
      signal: connectionSignal,
    });
    if (response.status === 503) return 'unavailable';
    if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream'))
      return 'offline';

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) return 'offline';
      expectActivity(snapshotIdleTimeout);
      buffer += decoder.decode(value, { stream: true });

      const separator = /\r?\n\r?\n/g;
      let boundary;
      let offset = 0;
      while ((boundary = separator.exec(buffer)) !== null) {
        if (boundary.index - offset > maxEventLength)
          throw new Error('Shared Live event is too large.');
        const snapshot = snapshotJson(buffer.slice(offset, boundary.index));
        offset = separator.lastIndex;
        if (snapshot !== undefined) await onSnapshot(JSON.parse(snapshot), connectionSignal);
      }
      buffer = buffer.slice(offset);
      if (buffer.length > maxEventLength) throw new Error('Shared Live event is too large.');
    }
  } catch {
    return 'offline';
  } finally {
    clearTimeout(idle);
    connection.abort();
  }
}

export async function watchTransitionTargets(port, onUpdate, signal) {
  if (signal.aborted) return;
  const origin = studioOrigin(port);
  let lastStatus;
  function update(status, targets) {
    if (signal.aborted || (status === lastStatus && status !== 'ready')) return;
    lastStatus = status;
    onUpdate(status === 'ready' ? { status, targets } : { status });
  }

  update('loading');
  let retry = reconnectDelay;
  while (!signal.aborted) {
    // A new connection has to establish its own snapshot, even if the publication stayed the same.
    let snapshotKey;
    const result = await readSnapshotStream(origin, signal, async (snapshot, connectionSignal) => {
      const publication = publicationFromState(snapshot, origin);
      const key = publication
        ? JSON.stringify([publication.publicationId, publication.manifestUrl])
        : null;
      if (key === snapshotKey) return;
      snapshotKey = key;
      if (!publication) {
        retry = reconnectDelay;
        update('unavailable');
        return;
      }

      update('loading');
      const manifest = await readManifest(
        publication.manifestUrl,
        AbortSignal.any([connectionSignal, AbortSignal.timeout(requestTimeout)]),
      );
      retry = reconnectDelay;
      try {
        const { publicationId, manifestUrl } = publication;
        update('ready', {
          publicationId,
          manifestUrl,
          ...transitionTargets(manifest, manifestUrl),
        });
      } catch {
        update('unavailable');
      }
    });
    if (signal.aborted) return;
    update(result);
    try {
      await delay(retry, undefined, { signal, ref: false });
    } catch (error) {
      if (signal.aborted) return;
      throw error;
    }
    retry = Math.min(retry * 2, maxReconnectDelay);
  }
}

function commandFor(manifest, action, settings) {
  if (Object.hasOwn(commands, action)) {
    if (coordinated(manifest))
      throw new Error('These keys require a single graphic. Use the Transition Logic browser.');
    return commands[action];
  }
  if (!Object.hasOwn(transitionActions, action))
    throw new Error('Unknown OGraf Studio Stream Deck action.');

  const { graphicId, lanes } = transitionTargets(manifest);
  const actionId = transitionActions[action];
  if (!exposesAction(manifest, actionId))
    throw new Error('The published template set does not expose this transition action.');
  if (settings?.graphicId !== graphicId)
    throw new Error('Select a target for the current template set in the Stream Deck browser.');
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
  const { api, options, publicationId, revision, manifestUrl, manifest } =
    await readPublication(port);
  if (
    (settings?.publicationId !== undefined && settings.publicationId !== publicationId) ||
    (settings?.manifestUrl !== undefined && settings.manifestUrl !== manifestUrl)
  ) {
    throw new Error('The published graphic changed. Select the lane or template again.');
  }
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
