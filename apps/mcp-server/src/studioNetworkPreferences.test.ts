import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOGrafAuthoringHost } from './index';
import { createSharedPlayoutHost, SHARED_PLAYOUT_ASSET_FILES } from './sharedPlayout';
import { parseStandaloneServerOptions } from './standaloneConfig';
import { createStudioNetworkPreferences } from './studioNetworkPreferences';

const local = '127.0.0.1';
const other = '127.0.0.2';
const custom = { mode: 'custom', address: other, requireDockPairing: true };
const headers = { 'X-OGraf-Network-Preferences': '1', 'Content-Type': 'application/json' };
const servers = new Set<Server>();
let folder: string;
let path: string;
let port: number;

async function listen(server: Server, address = local, bindPort = 0) {
  servers.add(server);
  server.listen(bindPort, address);
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function close(server: Server) {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
  servers.delete(server);
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'ograf-network-'));
  path = join(folder, 'network.json');
  const probe = createServer();
  port = await listen(probe);
  await close(probe);
});
afterEach(async () => {
  await Promise.all([...servers].map(close));
  await rm(folder, { recursive: true, force: true });
});

// A second loopback address exercises an actual rebind without exposing the test on a LAN.
function setup(args: string[] = [], available = true, settingsFile = path) {
  const interfaces = () => ({
    Ethernet: available
      ? [
          {
            address: other,
            family: 'IPv4' as const,
            internal: false,
            netmask: '255.0.0.0',
            cidr: other + '/8',
            mac: '00:00:00:00:00:00',
          },
        ]
      : [],
  });
  const options = parseStandaloneServerOptions(
    ['--playout-port', String(port), ...args],
    {},
    folder,
    interfaces(),
  );
  const host = createSharedPlayoutHost(
    local,
    new Map(SHARED_PLAYOUT_ASSET_FILES.map((name) => [name, Buffer.from(name)])),
  );
  const refresh = vi.fn();
  const network = createStudioNetworkPreferences(
    host,
    options.playout!,
    !!options.playoutHostOverride,
    refresh,
    settingsFile,
    interfaces,
  );
  const track = () => servers.add(host.httpServer);
  const start = async () => {
    await network.start();
    track();
  };
  const apply = async (input: unknown) => {
    const status = await network.apply(input);
    track();
    return status;
  };
  return { network, host, refresh, start, apply };
}

describe('standalone Network preferences', () => {
  it('remembers the mode and pairing across restarts, moving only the public listener', async () => {
    const { network, host, start, refresh } = setup();
    await start();
    const authoring = createOGrafAuthoringHost({
      workspaceRoot: folder,
      networkPreferences: network,
      sharedPlayout: host,
    });
    const origin = 'http://' + local + ':' + (await listen(authoring.httpServer));
    const url = origin + '/api/studio/network';
    const initial = await fetch(url, { headers });
    expect(initial.headers.get('cache-control')).toContain('no-store');
    expect(await initial.json()).toMatchObject({
      settings: { mode: 'auto', requireDockPairing: false },
      interfaces: [{ name: 'Ethernet', address: other }],
      activeHost: local,
      automaticHost: local,
      port,
    });
    const put = (body: unknown) =>
      fetch(url, {
        method: 'PUT',
        headers: { ...headers, Origin: origin },
        body: JSON.stringify(body),
      });
    const previous = host.httpServer;
    const changed = await put(custom);
    servers.add(host.httpServer);
    expect(await changed.json()).toMatchObject({ settings: custom, activeHost: other });
    expect(previous.listening).toBe(false);
    expect(refresh).toHaveBeenCalledOnce();
    expect((await fetch(origin + '/health')).ok).toBe(true);
    expect(await (await fetch(origin + '/api/shared-playout/status')).json()).toMatchObject({
      dockUrl: 'http://' + other + ':' + port + '/dock/',
      dockPairingRequired: true,
    });
    expect(
      (await fetch('http://' + other + ':' + port + '/api/studio/network', { headers })).ok,
    ).toBe(false);
    await close(host.httpServer);
    const restarted = setup();
    await restarted.start();
    expect(restarted.network.status()).toMatchObject({ settings: custom, activeHost: other });
    const same = restarted.host.httpServer;
    await restarted.apply({ ...custom, requireDockPairing: false });
    expect(restarted.host.httpServer).toBe(same);
    expect(restarted.host.entryLinks().dockPairingRequired).toBe(false);
    expect(restarted.refresh).not.toHaveBeenCalled();
    const localOnly = { mode: 'localhost', requireDockPairing: false };
    await restarted.apply(localOnly);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(localOnly);
    await close(restarted.host.httpServer);
    const last = setup();
    await last.start();
    expect(last.network.status()).toMatchObject({ settings: localOnly, activeHost: local });
  });
  it('denies foreign origins, proxies, invalid settings and changes when disabled', async () => {
    const { network, start } = setup();
    await start();
    const { httpServer } = createOGrafAuthoringHost({
      networkPreferences: network,
      workspaceRoot: folder,
    });
    const url = 'http://' + local + ':' + (await listen(httpServer)) + '/api/studio/network';
    expect((await fetch(url)).status).toBe(403);
    const rejectedHeaders: Record<string, string>[] = [
      { Origin: 'http://localhost:9001' },
      { 'X-Forwarded-For': '127.0.0.1' },
      { Origin: 'null' },
    ];
    for (const extra of rejectedHeaders) {
      expect(
        (
          await fetch(url, {
            method: 'PUT',
            headers: { ...headers, ...extra },
            body: JSON.stringify(custom),
          })
        ).status,
      ).toBe(403);
    }
    for (const body of [
      { ...custom, address: '0.0.0.0' },
      { ...custom, address: '192.0.2.1' },
      { ...custom, mode: 'localhost' },
      { mode: 'auto' },
      { ...custom, port: 8000 },
    ]) {
      expect(
        (await fetch(url, { method: 'PUT', headers, body: JSON.stringify(body) })).status,
      ).toBe(400);
    }
    const disabled = createOGrafAuthoringHost({ workspaceRoot: folder });
    const off =
      'http://' + local + ':' + (await listen(disabled.httpServer)) + '/api/studio/network';
    expect((await fetch(off, { headers })).status).toBe(503);
    expect(network.status().activeHost).toBe(local);
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('preserves saved preferences and live links if a port is busy or saving fails', async () => {
    const { start, apply, host, refresh } = setup();
    await start();
    const original = { mode: 'localhost', requireDockPairing: false };
    await apply(original);
    const busy = createServer();
    await listen(busy, other, port);
    await expect(apply(custom)).rejects.toMatchObject({ status: 409 });
    expect(host.entryLinks()).toMatchObject({
      dockPairingRequired: false,
      dockUrl: 'http://' + local + ':' + port + '/dock/',
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(original);
    await close(host.httpServer);
    await close(busy);
    const invalid = setup([], true, join(path, 'network.json'));
    await invalid.start();
    await expect(invalid.apply(custom)).rejects.toMatchObject({ status: 500 });
    expect(invalid.network.status().activeHost).toBe(local);
    await listen(createServer(), other, port);
  });
  it('recovers a failed initial bind and rejects overlapping changes', async () => {
    const busy = createServer();
    await listen(busy, local, port);
    const { start, network, apply } = setup();
    await expect(start()).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(network.status()).toMatchObject({
      activeHost: null,
      notice: expect.stringContaining('retry'),
    });
    const first = apply(custom);
    await expect(apply(custom)).rejects.toMatchObject({ status: 409 });
    expect(await first).toMatchObject({ activeHost: other, notice: undefined });
  });
  it('keeps missing adapters local and preserves the file across explicit startup overrides', async () => {
    const saved = { ...custom, requireDockPairing: false };
    await writeFile(path, JSON.stringify(saved));
    const absent = setup([], false);
    await absent.start();
    expect(absent.network.status()).toMatchObject({
      activeHost: local,
      settings: saved,
      notice: expect.stringContaining('unavailable'),
    });
    await close(absent.host.httpServer);
    const explicit = setup(['--playout-host', local, '--require-dock-pairing']);
    await explicit.start();
    expect(explicit.network.status()).toMatchObject({
      activeHost: local,
      settings: { mode: 'localhost', requireDockPairing: true },
    });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(saved);
  });
  it('fails closed on a malformed profile and lets Apply repair it', async () => {
    await writeFile(path, '{');
    const { network, start, apply } = setup();
    await start();
    expect(network.status()).toMatchObject({
      activeHost: local,
      settings: { mode: 'localhost', requireDockPairing: true },
      notice: expect.stringContaining('repair'),
    });
    await apply({ mode: 'auto', requireDockPairing: false });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({
      mode: 'auto',
      requireDockPairing: false,
    });
  });
});
