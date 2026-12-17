import { afterEach, expect, it, vi } from 'vitest';
import {
  networkChange,
  networkPreferences,
  playoutAddress,
  type NetworkStatus,
} from './networkPreferences';

const status: NetworkStatus = {
  settings: { mode: 'auto', requireDockPairing: false },
  interfaces: [{ name: 'Wi-Fi', address: '192.168.1.10' }],
  automaticHost: '192.168.1.10',
  activeHost: '192.168.1.10',
  port: 4320,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('reads network preferences without saving and submits only the settings on Apply', async () => {
  const request = vi.fn(async () => Response.json(status));
  vi.stubGlobal('fetch', request);
  expect(await networkPreferences()).toEqual(status);
  const headers = { 'X-OGraf-Network-Preferences': '1' };
  expect(request).toHaveBeenCalledWith(
    '/api/studio/network',
    expect.objectContaining({
      method: 'GET',
      body: undefined,
      cache: 'no-store',
      credentials: 'same-origin',
      headers,
    }),
  );
  const draft = { mode: 'localhost', requireDockPairing: true } as const;
  expect(networkChange(status, draft)).toMatchObject({ canApply: true, host: '127.0.0.1' });
  expect(request).toHaveBeenCalledTimes(1);
  await networkPreferences(draft);
  expect(request).toHaveBeenLastCalledWith(
    '/api/studio/network',
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify(draft),
      headers: { ...headers, 'Content-Type': 'application/json' },
    }),
  );
});

it('allows applying a new automatic address and retrying a failed startup bind', () => {
  expect(networkChange(status, status.settings).canApply).toBe(false);
  expect(
    networkChange({ ...status, automaticHost: '192.168.1.11' }, status.settings).canApply,
  ).toBe(true);
  expect(networkChange({ ...status, activeHost: null }, status.settings).canApply).toBe(true);
  expect(networkChange(status, { ...status.settings, requireDockPairing: true }).canApply).toBe(
    true,
  );
  expect(playoutAddress('fd00::1', status.port)).toBe('http://[fd00::1]:4320');
});

it('keeps an unavailable saved address distinct from an active localhost fallback', () => {
  const settings = { mode: 'custom', address: '192.168.1.9', requireDockPairing: true } as const;
  const fallback = {
    ...status,
    settings,
    activeHost: '127.0.0.1',
    notice: 'Interface unavailable',
  };
  expect(networkChange(fallback, settings)).toMatchObject({ unavailable: true, canApply: false });
  expect(networkChange(fallback, { ...settings, address: status.automaticHost }).canApply).toBe(
    true,
  );
  expect(networkChange(fallback, { mode: 'localhost', requireDockPairing: true }).canApply).toBe(
    true,
  );
});

it('reports unavailable servers, invalid status and actionable server errors', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
      )
      .mockResolvedValueOnce(Response.json({ ...status, interfaces: [{}] }))
      .mockResolvedValueOnce(Response.json({ error: 'Address in use.' }, { status: 409 })),
  );
  await expect(networkPreferences()).rejects.toThrow('unavailable');
  await expect(networkPreferences()).rejects.toThrow('could not confirm');
  await expect(networkPreferences(status.settings)).rejects.toThrow('Address in use.');
});
