import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import express, { type Express } from 'express';
import { z } from 'zod';
import type { SharedPlayoutHost } from './sharedPlayout';
import {
  defaultPlayoutHost,
  parsePlayoutHost,
  type StandaloneServerOptions,
} from './standaloneConfig';
import { studioUserSettingsDirectory } from './studioWorkspacePreferences';

const loopback = '127.0.0.1';
const preferences = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.enum(['auto', 'localhost']), requireDockPairing: z.boolean() }),
  z.strictObject({
    mode: z.literal('custom'),
    address: z.string().refine((value) => isIP(value) !== 0 && !value.includes('%')),
    requireDockPairing: z.boolean(),
  }),
]);
type Settings = z.infer<typeof preferences>;

function interfaceChoices(adapters: ReturnType<typeof networkInterfaces>) {
  const interfaces = [];
  for (const [name, entries] of Object.entries(adapters)) {
    for (const entry of entries ?? []) {
      if (
        entry.internal ||
        entry.address.includes('%') ||
        (entry.family === 'IPv6' && entry.scopeid) ||
        entry.address === '0.0.0.0' ||
        entry.address === '::'
      )
        continue;
      interfaces.push({ name, address: parsePlayoutHost(entry.address) });
    }
  }
  return { interfaces, automaticHost: defaultPlayoutHost(adapters) };
}

async function save(path: string, settings: Settings) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, JSON.stringify(settings) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

class PreferenceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createStudioNetworkPreferences(
  host: SharedPlayoutHost,
  options: NonNullable<StandaloneServerOptions['playout']>,
  overrideHost: boolean,
  onAddressChange: () => void,
  path = join(studioUserSettingsDirectory(), 'network.json'),
  adapters = networkInterfaces,
) {
  const { port } = options;
  let settings: Settings = { mode: 'auto', requireDockPairing: false };
  let notice: string | undefined;
  let busy = true;
  const choices = () => interfaceChoices(adapters());
  function status() {
    const bound = host.httpServer.address();
    return {
      settings,
      ...choices(),
      activeHost: bound && typeof bound !== 'string' ? bound.address : null,
      port,
      notice,
    };
  }
  function addressFor(next: Settings) {
    if (next.mode === 'localhost') return loopback;
    const { interfaces, automaticHost } = choices();
    if (next.mode === 'custom') {
      if (!interfaces.some((item) => item.address === next.address))
        throw new PreferenceError(
          400,
          'The selected address is unavailable. Refresh the interface list and choose a current address.',
        );
      return next.address;
    }
    return automaticHost;
  }

  async function start() {
    const messages: string[] = [];
    try {
      try {
        settings = preferences.parse(JSON.parse(await readFile(path, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          settings = { mode: 'localhost', requireDockPairing: true };
          messages.push(
            'Could not read network preferences. Using local defaults with Dock pairing. Apply to repair them.',
          );
        }
      }
      if (options.requireDockPairing) settings.requireDockPairing = true;
      if (overrideHost || options.requireDockPairing)
        messages.push('Command-line options override saved settings at startup.');
      let address: string;
      if (overrideHost) {
        address = options.host;
        settings =
          address === loopback || address === '::1'
            ? { mode: 'localhost', requireDockPairing: settings.requireDockPairing }
            : { mode: 'custom', address, requireDockPairing: settings.requireDockPairing };
      } else {
        try {
          address = addressFor(settings);
        } catch (error) {
          if (!(error instanceof PreferenceError)) throw error;
          address = loopback;
          messages.push(
            'The saved interface is unavailable. Using localhost until you select an available interface or restart with it connected.',
          );
        }
      }
      await host.reconfigure(
        { host: address, port, requireDockPairing: settings.requireDockPairing },
        async () => {},
      );
    } catch (error) {
      messages.push(
        'Playout could not start on port ' +
          port +
          '. Check the interface and port, then Apply to retry.',
      );
      throw error;
    } finally {
      notice = messages.join(' ') || undefined;
      busy = false;
    }
  }

  async function apply(input: unknown) {
    if (busy)
      throw new PreferenceError(
        409,
        'A network change is in progress. Try again once it finishes.',
      );
    const parsed = preferences.safeParse(input);
    if (!parsed.success)
      throw new PreferenceError(
        400,
        'Choose a network mode, a valid interface if custom, and a Dock pairing setting.',
      );
    const next = parsed.data;
    const address = addressFor(next);
    const previous = host.httpServer;
    busy = true;
    try {
      await host.reconfigure(
        { host: address, port, requireDockPairing: next.requireDockPairing },
        async () => {
          try {
            await save(path, next);
          } catch {
            throw new PreferenceError(
              500,
              'Could not save network preferences. Check your Studio settings folder permissions.',
            );
          }
        },
      );
      settings = next;
      notice = undefined;
    } catch (error) {
      if (error instanceof PreferenceError) throw error;
      throw new PreferenceError(
        409,
        'Could not start playout on ' +
          address +
          ' at port ' +
          port +
          '. Check whether the address is available and the port is free.',
      );
    } finally {
      busy = false;
    }
    if (previous !== host.httpServer) onAddressChange();
    return status();
  }

  return { start, status, apply };
}
export type StudioNetworkPreferences = ReturnType<typeof createStudioNetworkPreferences>;

export function installStudioNetworkPreferences(app: Express, network?: StudioNetworkPreferences) {
  const route = app.route('/api/studio/network');
  route.all((request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    const origin = request.get('origin');
    const site = request.get('sec-fetch-site');
    if (
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') ||
      request.get('X-OGraf-Network-Preferences') !== '1' ||
      (origin && origin !== 'http://' + request.get('host')) ||
      (site && site !== 'same-origin') ||
      Object.keys(request.headers).some(
        (name) => name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-'),
      )
    ) {
      return response
        .status(403)
        .json({ error: 'Use the local Studio editor to manage the network.' });
    }
    if (!network)
      return response
        .status(503)
        .json({ error: 'Network settings require standalone Studio with playout enabled.' });
    next();
  });
  route.get((_request, response) => response.json(network!.status()));
  route.put(express.json({ limit: '2kb' }), async (request, response) => {
    try {
      return response.json(await network!.apply(request.body));
    } catch (error) {
      if (error instanceof PreferenceError)
        return response.status(error.status).json({ error: error.message });
      return response
        .status(500)
        .json({ error: 'Could not read the network configuration. Refresh Network preferences.' });
    }
  });
}
