export type NetworkSettings = { requireDockPairing: boolean } & (
  { mode: 'auto' | 'localhost'; address?: never } | { mode: 'custom'; address: string }
);

export interface NetworkStatus {
  settings: NetworkSettings;
  interfaces: { name: string; address: string }[];
  automaticHost: string;
  activeHost: string | null;
  port: number;
  notice?: string;
}

function validStatus(value: unknown): value is NetworkStatus {
  const status = value as Partial<NetworkStatus> | null;
  const settings = status?.settings;
  return (
    !!settings &&
    typeof settings.requireDockPairing === 'boolean' &&
    (settings.mode === 'localhost' ||
      settings.mode === 'auto' ||
      (settings.mode === 'custom' && typeof settings.address === 'string')) &&
    Array.isArray(status.interfaces) &&
    status.interfaces.every(
      (item) => typeof item?.name === 'string' && typeof item.address === 'string',
    ) &&
    typeof status.automaticHost === 'string' &&
    (status.activeHost === null || typeof status.activeHost === 'string') &&
    Number.isInteger(status.port) &&
    (status.notice === undefined || typeof status.notice === 'string')
  );
}

/** Read or apply the standalone server's settings. Nothing is stored with the project. */
export async function networkPreferences(
  settings?: NetworkSettings,
  signal?: AbortSignal,
): Promise<NetworkStatus> {
  const response = await fetch('/api/studio/network', {
    method: settings ? 'PUT' : 'GET',
    headers: {
      'X-OGraf-Network-Preferences': '1',
      ...(settings && { 'Content-Type': 'application/json' }),
    },
    body: settings && JSON.stringify(settings),
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  const body: unknown = await response.json().catch(() => null);
  if (
    !response.ok &&
    body &&
    typeof body === 'object' &&
    'error' in body &&
    typeof body.error === 'string'
  )
    throw new Error(body.error);
  if (
    response.status === 404 ||
    response.status === 503 ||
    response.headers.get('content-type')?.includes('text/html')
  )
    throw new Error(
      'Network preferences are unavailable. Start standalone Studio with shared playout enabled.',
    );
  if (!response.ok || !validStatus(body))
    throw new Error(
      'Studio could not confirm the network settings. Refresh interfaces to check again.',
    );
  return body;
}

export function playoutAddress(host: string, port: number) {
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}

export function networkChange(status: NetworkStatus, draft: NetworkSettings) {
  const { settings, activeHost, automaticHost, interfaces } = status;
  const host =
    draft.mode === 'custom' ? draft.address : draft.mode === 'auto' ? automaticHost : '127.0.0.1';
  const unavailable = draft.mode === 'custom' && !interfaces.some((item) => item.address === host);
  const changed =
    host !== activeHost ||
    draft.mode !== settings.mode ||
    draft.address !== settings.address ||
    draft.requireDockPairing !== settings.requireDockPairing;
  return { host, unavailable, canApply: !unavailable && (changed || !!status.notice) };
}
