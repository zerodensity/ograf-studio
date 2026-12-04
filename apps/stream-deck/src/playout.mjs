import { randomUUID } from 'node:crypto';

export const defaultStudioPort = 4318;

const commands = {
  next: { kind: 'play', delta: 1 },
  previous: { kind: 'play', delta: -1 },
  out: { kind: 'stop' },
};

export async function runTransport(action, port = defaultStudioPort) {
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
  if (typeof publicationId !== 'string' || !Number.isSafeInteger(revision) || revision < 1) {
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
  if (
    manifest.customActions?.some(({ id }) => id === 'transition.take') &&
    Object.keys(manifest.schema?.properties?.slots?.properties ?? {}).length > 0
  ) {
    throw new Error('These keys require a single graphic. Open a single template in Studio.');
  }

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
        command: commands[action],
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
