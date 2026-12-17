import { once } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loadTransitionTargets,
  runTransport,
  watchTransitionTargets,
  type TransitionTargetUpdate,
} from '../../stream-deck/src/playout.mjs';
import { createOGrafAuthoringHost } from './index';
import { createSharedPlayoutHost, SHARED_PLAYOUT_ASSET_FILES } from './sharedPlayout';

const pkg = {
  manifestFileName: 'test-graphic.ograf.json',
  manifest: {
    $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json',
    id: 'test-graphic',
    name: 'Shared preview fixture',
    main: 'main.js',
    supportsRealTime: true,
    supportsNonRealTime: false,
    schema: {
      type: 'object',
      properties: { headline: { type: 'string' }, subtitle: { type: 'string' } },
    },
    customActions: [{ id: 'pulse', name: 'Pulse' }],
  },
  mainJs: 'export default class extends HTMLElement {};',
  resources: [{ path: 'assets/fixture.bin', data: 'AAH/', base64: true }],
};
const secondPkg = { ...pkg, mainJs: `${pkg.mainJs}\n// Second publication.` };
const autoplay = { revision: 1, command: { kind: 'play', delta: 1 } };
const legacyOperatorKey = 'legacy-test-key'.padEnd(32, 'x');
const lane = {
  type: 'object',
  properties: { stateId: { type: 'string', enum: ['', 'main', 'other'] } },
};
const coordinatedPkg = {
  ...pkg,
  manifest: {
    ...pkg.manifest,
    schema: {
      type: 'object',
      properties: {
        slots: { type: 'object', properties: { left: lane, right: lane } },
      },
    },
    customActions: ['patch', 'take', 'out', 'clear'].map((name) => ({
      id: `transition.${name}`,
      name,
    })),
  },
};

function streamDeckLane(title: string, labels: Record<string, string>) {
  return {
    type: 'object',
    title,
    properties: {
      stateId: {
        type: 'string',
        enum: ['', ...Object.keys(labels)],
        gddOptions: { labels: { '': 'Off', ...labels } },
      },
    },
  };
}

const streamDeckSet = {
  ...coordinatedPkg,
  manifest: {
    ...coordinatedPkg.manifest,
    id: 'news-package',
    name: 'News Package',
    schema: {
      type: 'object',
      properties: {
        slots: {
          type: 'object',
          properties: {
            headline: streamDeckLane('Headline', {
              'regular-headline': 'Regular Headline',
              'breaking-headline': 'Breaking Headline',
            }),
            bug: streamDeckLane('Channel Bug', { 'channel-logo': 'Channel Logo' }),
            dependency: streamDeckLane('Dependency', {}),
          },
        },
      },
    },
  },
};

const servers: Server[] = [];
const hosts: ReturnType<typeof createSharedPlayoutHost>[] = [];

async function listen(server: Server, port = 0, host = '127.0.0.1'): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  return `http://${host}:${(server.address() as AddressInfo).port}/`;
}

afterEach(async () => {
  for (const host of hosts.splice(0)) host.disconnectClients();
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function setup(
  limits?: Parameters<typeof createSharedPlayoutHost>[2],
  publicPort = 0,
  { bindHost = '127.0.0.1', requireDockPairing = true } = {},
) {
  const assets = new Map(SHARED_PLAYOUT_ASSET_FILES.map((name) => [name, Buffer.from(name)]));
  const host = createSharedPlayoutHost(bindHost, assets, limits, legacyOperatorKey, {
    requireDockPairing,
  });
  hosts.push(host);
  const lan = await listen(host.httpServer, publicPort, bindHost);
  const editor = await listen(createOGrafAuthoringHost({ sharedPlayout: host }).httpServer);
  return { editor, lan, host };
}

function post(url: string, body: unknown, origin?: string) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify(body),
  });
}

async function publish(editor: string, body: unknown = pkg) {
  const response = await post(editor + 'api/shared-playout/publish', body);
  expect(response.status).toBe(201);
  const links = (await response.json()) as {
    publicationId: string;
    viewerUrl: string;
    outputUrl: string;
    operatorUrl: string;
    dockUrl: string;
  };
  // Existing cue/transport cases deliberately keep exercising the supported token routes.
  // Fixed browser entry points and their pairing boundary have separate coverage below.
  return {
    ...links,
    fixedOperatorUrl: links.operatorUrl,
    operatorUrl: new URL(`../control/${legacyOperatorKey}/`, links.viewerUrl).href,
  };
}

async function issuePairingCode(editor: string) {
  const response = await post(
    `${editor}api/shared-playout/pairing-code`,
    {},
    new URL(editor).origin,
  );
  expect(response.status).toBe(200);
  const value = (await response.json()) as { code: string; expiresAt: number };
  expect(typeof value.code).toBe('string');
  expect(value.code.length).toBeGreaterThanOrEqual(6);
  expect(value.expiresAt).toBeGreaterThan(Date.now());
  return value;
}

async function pairBrowser(editor: string, entry: string) {
  const { code } = await issuePairingCode(editor);
  const response = await post(`${entry}pair`, { code }, new URL(entry).origin);
  expect(response.status).toBe(204);
  const setCookie = response.headers.get('set-cookie');
  expect(setCookie).toBeTruthy();
  expect(setCookie).toMatch(/;\s*HttpOnly/i);
  expect(setCookie).toMatch(/;\s*SameSite=Strict/i);
  expect(setCookie).toMatch(/;\s*(?:Max-Age=[1-9]\d*|Expires=)/i);
  return { cookie: setCookie!.split(';')[0]!, setCookie: setCookie! };
}

function pairedPost(url: string, body: unknown, cookie: string, origin = new URL(url).origin) {
  return fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('same-computer fixed Dock access', () => {
  it('opens the Dock without a cookie while the Operator and write origins remain protected', async () => {
    const { editor, lan, host } = await setup(undefined, 0, { requireDockPairing: false });
    const { dockUrl, fixedOperatorUrl, publicationId } = await publish(editor);
    expect(host.entryLinks().dockPairingRequired).toBe(false);
    const localPage = await fetch(dockUrl);
    expect(localPage.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    expect(await localPage.text()).toBe('shared-playout.html');
    expect(await (await fetch(fixedOperatorUrl)).text()).toBe('shared-playout-pair.html');
    const { cookie } = await pairBrowser(editor, fixedOperatorUrl);
    const pairedPage = await fetch(dockUrl, { headers: { Cookie: cookie } });
    expect(pairedPage.headers.has('content-security-policy')).toBe(false);
    expect(await pairedPage.text()).toBe('shared-playout.html');
    for (const prefix of ['preview/', 'output/'])
      expect((await fetch(lan + prefix)).headers.has('content-security-policy')).toBe(false);
    const proxied = await fetch(dockUrl + 'state', { headers: { 'X-Forwarded-For': '127.0.0.1' } });
    expect(proxied.status).toBe(401);
    expect((await fetch(dockUrl + 'shared-playout.js')).status).toBe(200);
    expect(await (await fetch(dockUrl + 'state')).json()).toMatchObject({
      publicationId,
      canControl: true,
    });
    const stream = await fetch(dockUrl + 'events');
    try {
      expect(stream.headers.get('content-type')).toContain('text/event-stream');
    } finally {
      await stream.body?.cancel();
    }
    const origin = new URL(lan).origin;
    const command = {
      publicationId,
      expectedRevision: 1,
      requestId: 'local-dock-stop',
      command: { kind: 'stop' },
    };
    expect((await post(dockUrl + 'command', command)).status).toBe(403);
    expect((await post(dockUrl + 'command', command, 'http://elsewhere.invalid')).status).toBe(403);
    expect((await post(fixedOperatorUrl + 'command', command, origin)).status).toBe(401);
    expect(await (await post(dockUrl + 'command', command, origin)).json()).toEqual({
      revision: 2,
    });
  });

  it('requires a different TCP peer to pair regardless of forwarded headers', async () => {
    const { lan } = await setup(undefined, 0, { requireDockPairing: false });
    const fromDifferentPeer = (path: string, method = 'GET') =>
      new Promise<{ status?: number; body: string }>((resolve, reject) => {
        request(
          new URL(path, lan),
          {
            method,
            localAddress: '127.0.0.2',
            headers: {
              Origin: new URL(lan).origin,
              Forwarded: 'for=127.0.0.1',
              'X-Forwarded-For': '127.0.0.1',
            },
          },
          (response) => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', (chunk) => (body += chunk));
            response.on('end', () => resolve({ status: response.statusCode, body }));
            response.on('error', reject);
          },
        )
          .on('error', reject)
          .end();
      });
    expect(await fromDifferentPeer('dock/')).toEqual({
      status: 200,
      body: 'shared-playout-pair.html',
    });
    expect((await fromDifferentPeer('dock/state')).status).toBe(401);
    expect((await fromDifferentPeer('dock/command', 'POST')).status).toBe(401);
  });

  const privateInterface = Object.values(networkInterfaces())
    .flat()
    .find(
      (entry) =>
        entry?.family === 'IPv4' &&
        !entry.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
    );
  it.skipIf(!privateInterface)(
    'recognizes the Studio computer at its advertised LAN address',
    async () => {
      const { lan } = await setup(undefined, 0, {
        bindHost: privateInterface!.address,
        requireDockPairing: false,
      });
      expect(await (await fetch(lan + 'dock/')).text()).toBe('shared-playout.html');
      expect(await (await fetch(lan + 'dock/state')).json()).toMatchObject({ canControl: true });
    },
  );
});

describe('fixed browser playout pairing', () => {
  it('advertises fixed links without the operator key and serves a public pairing shell', async () => {
    const { editor, lan, host } = await setup();
    const expected = {
      viewerUrl: `${lan}preview/`,
      outputUrl: `${lan}output/`,
      operatorUrl: `${lan}control/`,
      dockUrl: `${lan}dock/`,
      dockPairingRequired: true,
    };
    expect(host.entryLinks()).toEqual(expected);
    const status = await (await fetch(`${editor}api/shared-playout/status`)).json();
    expect(status).toEqual({ enabled: true, ...expected });
    const published = await (await post(`${editor}api/shared-playout/publish`, pkg)).json();
    expect(published).toMatchObject(expected);
    expect(JSON.stringify({ status, published })).not.toContain(legacyOperatorKey);
    for (const entry of [expected.operatorUrl, expected.dockUrl]) {
      const bare = await fetch(entry.slice(0, -1), { redirect: 'manual' });
      expect(bare.status).toBe(307);
      expect(bare.headers.get('location')).toBe(new URL(entry).pathname);
      const page = await fetch(entry);
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control')).toContain('no-store');
      const html = await page.text();
      expect(html).toBe('shared-playout-pair.html');
      expect(html).not.toContain(legacyOperatorKey);
    }
  });

  it('requires the exact authoring Origin to issue a code, keeping issuance off the LAN listener', async () => {
    const { editor, lan } = await setup();
    const route = `${editor}api/shared-playout/pairing-code`;
    expect((await post(route, {})).status).toBe(403);
    expect((await post(route, {}, 'http://elsewhere.invalid')).status).toBe(403);
    expect((await post(`${lan}api/shared-playout/pairing-code`, {})).status).toBe(404);
    const issued = await issuePairingCode(editor);
    expect(JSON.stringify(issued)).not.toContain(legacyOperatorKey);
  });

  it('rejects wrong, reused and malformed codes without exposing them in errors', async () => {
    const { editor, lan } = await setup();
    const { code } = await issuePairingCode(editor);
    const pair = `${lan}control/pair`;
    const origin = new URL(lan).origin;
    expect((await post(pair, { code: 123456 }, origin)).status).toBe(400);
    expect((await post(pair, { code, extra: 'not accepted' }, origin)).status).toBe(400);
    const wrongCode = `${code.startsWith('0') ? '1' : '0'}${code.slice(1)}`;
    const wrong = await post(pair, { code: wrongCode }, origin);
    expect(wrong.status).toBe(403);
    expect(await wrong.text()).not.toContain(code);
    expect((await post(pair, { code }, origin)).status).toBe(204);
    const reused = await post(`${lan}dock/pair`, { code }, origin);
    expect(reused.status).toBe(403);
    expect(await reused.text()).not.toContain(code);
  });

  it('rejects an expired code without waiting for a real expiry timer', async () => {
    const { editor, lan } = await setup();
    const { code, expiresAt } = await issuePairingCode(editor);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt + 1);
    try {
      expect((await post(`${lan}control/pair`, { code }, new URL(lan).origin)).status).toBe(403);
    } finally {
      clock.mockRestore();
    }
  });

  it('checks pairing Origin without consuming a valid code for a foreign page', async () => {
    const { editor, lan } = await setup();
    const { code } = await issuePairingCode(editor);
    const route = `${lan}dock/pair`;
    expect((await post(route, { code })).status).toBe(403);
    expect((await post(route, { code }, 'http://elsewhere.invalid')).status).toBe(403);
    expect((await post(route, { code }, new URL(lan).origin)).status).toBe(204);
  });

  it('gates fixed state, events, mutations and runtime assets while the pairing shell stays loadable', async () => {
    const { editor, lan } = await setup();
    await publish(editor);
    for (const path of ['control/', 'dock/']) {
      const entry = lan + path;
      for (const api of ['state', 'events']) expect((await fetch(entry + api)).status).toBe(401);
      for (const action of ['command', 'mode', 'input', 'take-template'])
        expect((await post(entry + action, {}, new URL(lan).origin)).status).toBe(401);
      expect(
        (await fetch(entry + 'state', { headers: { Cookie: 'not-a-session=bad' } })).status,
      ).toBe(401);
      for (const asset of ['shared-playout.js', 'ograf-player.js', 'preview-controls.css'])
        expect((await fetch(entry + asset)).status).toBe(401);
    }
  });

  it('pairs one browser for both fixed views while a separate browser remains unpaired', async () => {
    const { editor, lan } = await setup();
    const { publicationId, viewerUrl, dockUrl, fixedOperatorUrl } = await publish(editor);
    const { cookie, setCookie } = await pairBrowser(editor, dockUrl);
    expect(setCookie).not.toContain(legacyOperatorKey);
    for (const entry of [fixedOperatorUrl, dockUrl]) {
      const page = await fetch(entry, { headers: { Cookie: cookie } });
      expect(await page.text()).toBe('shared-playout.html');
      expect(
        await (await fetch(entry + 'state', { headers: { Cookie: cookie } })).json(),
      ).toMatchObject({ publicationId, canControl: true });
      expect((await fetch(entry + 'state')).status).toBe(401);
      for (const asset of ['shared-playout.js', 'ograf-player.js', 'preview-controls.css'])
        expect((await fetch(entry + asset, { headers: { Cookie: cookie } })).status).toBe(200);
      const streamAbort = new AbortController();
      const stream = await fetch(entry + 'events', {
        headers: { Cookie: cookie },
        signal: streamAbort.signal,
      });
      try {
        expect(stream.status).toBe(200);
        expect(stream.headers.get('content-type')).toContain('text/event-stream');
        const reader = stream.body!.getReader();
        const first = await reader.read();
        expect(new TextDecoder().decode(first.value)).toContain('event: snapshot');
        await reader.cancel();
      } finally {
        streamAbort.abort();
      }
    }
    expect(
      await (await fetch(viewerUrl + 'state', { headers: { Cookie: cookie } })).json(),
    ).toMatchObject({ canControl: false });
    expect((await fetch(`${lan}output/state`, { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it('requires exact Origin on paired commands and mode changes, preserving view-only routes', async () => {
    const { editor, lan } = await setup();
    const { publicationId } = await publish(editor);
    const { cookie } = await pairBrowser(editor, `${lan}control/`);
    for (const prefix of ['control/', 'dock/']) {
      for (const action of ['command', 'mode', 'input', 'take-template']) {
        const route = lan + prefix + action;
        expect((await pairedPost(route, {}, cookie, '')).status).toBe(403);
        expect((await pairedPost(route, {}, cookie, 'http://elsewhere.invalid')).status).toBe(403);
      }
    }
    for (const prefix of ['preview/', 'output/'])
      expect((await pairedPost(lan + prefix + 'command', {}, cookie)).status).toBe(403);
    expect((await pairedPost(`${lan}dock/mode`, { syncViewers: false }, cookie)).status).toBe(200);
    const command = {
      publicationId,
      expectedRevision: 1,
      requestId: 'paired-stop',
      command: { kind: 'stop' },
    };
    expect(await (await pairedPost(`${lan}control/command`, command, cookie)).json()).toEqual({
      revision: 2,
    });
  });

  it('keeps a paired cookie valid after restarting at the same origin with the same stored key', async () => {
    const first = await setup();
    const { cookie } = await pairBrowser(first.editor, `${first.lan}control/`);
    const port = Number(new URL(first.lan).port);
    first.host.disconnectClients();
    await new Promise<void>((resolve) => first.host.httpServer.close(() => resolve()));
    const restarted = await setup(undefined, port);
    expect(restarted.lan).toBe(first.lan);
    expect(
      await (await fetch(`${restarted.lan}dock/state`, { headers: { Cookie: cookie } })).json(),
    ).toMatchObject({ canControl: true });
  });

  it('separates cookies by listener port and rejects a signature copied under another cookie name', async () => {
    const first = await setup();
    const second = await setup();
    const a = await pairBrowser(first.editor, `${first.lan}control/`);
    const b = await pairBrowser(second.editor, `${second.lan}control/`);
    const split = (cookie: string) =>
      [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1)] as const;
    const [firstName, firstValue] = split(a.cookie);
    const [secondName] = split(b.cookie);
    expect(firstName).not.toBe(secondName);
    expect(
      (await fetch(`${second.lan}control/state`, { headers: { Cookie: a.cookie } })).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${second.lan}control/state`, {
          headers: { Cookie: `${secondName}=${firstValue}` },
        })
      ).status,
    ).toBe(401);
  });
});

describe('Stream Deck transport over Shared Live', () => {
  it('sends Take In, Next, Previous and Out to the published graphic', async () => {
    const { editor, host } = await setup();
    await publish(editor);
    const port = Number(new URL(editor).port);

    await runTransport('out', port);
    await runTransport('next', port);
    await runTransport('next', port);
    await runTransport('previous', port);
    await runTransport('out', port);

    expect(host.readStudioState().commands.map(({ command }) => command)).toEqual([
      autoplay.command,
      { kind: 'stop' },
      { kind: 'play', delta: 1 },
      { kind: 'play', delta: 1 },
      { kind: 'play', delta: -1 },
      { kind: 'stop' },
    ]);
  });

  it('keeps standalone keys separate from coordinated keys', async () => {
    const { editor, host } = await setup();
    const port = Number(new URL(editor).port);
    await expect(runTransport('next', port)).rejects.toThrow('Open a graphic');
    await expect(loadTransitionTargets(port)).rejects.toThrow('Open a graphic');

    await publish(editor);
    await expect(loadTransitionTargets(port)).rejects.toThrow('Transition Logic template set');

    await publish(editor, coordinatedPkg);
    const revision = host.readStudioState().revision;
    await expect(runTransport('out', port)).rejects.toThrow('single graphic');
    expect(host.readStudioState().revision).toBe(revision);
  });

  it('discovers labeled lane templates and sends scoped Take and Out cues', async () => {
    const { editor, host } = await setup();
    const { publicationId } = await publish(editor, streamDeckSet);
    const port = Number(new URL(editor).port);
    expect(await loadTransitionTargets(port)).toEqual({
      publicationId,
      manifestUrl: expect.stringContaining(editor + 'api/shared-playout/packages/'),
      graphicId: 'news-package',
      graphicName: 'News Package',
      lanes: [
        {
          id: 'headline',
          label: 'Headline',
          templates: [
            { id: 'regular-headline', label: 'Regular Headline' },
            { id: 'breaking-headline', label: 'Breaking Headline' },
          ],
        },
        {
          id: 'bug',
          label: 'Channel Bug',
          templates: [{ id: 'channel-logo', label: 'Channel Logo' }],
        },
        { id: 'dependency', label: 'Dependency', templates: [] },
      ],
    });
    expect(host.readStudioState().commands).toEqual([autoplay]);

    const graphicId = 'news-package';
    await runTransport('take-template', port, {
      graphicId,
      slotId: 'headline',
      stateId: 'breaking-headline',
    });
    await runTransport('take-template', port, {
      graphicId,
      slotId: 'bug',
      stateId: 'channel-logo',
    });
    await runTransport('take-lane-out', port, { graphicId, slotId: 'headline' });

    expect(host.readStudioState().commands).toEqual([
      autoplay,
      {
        revision: 2,
        command: {
          kind: 'action',
          actionId: 'transition.take',
          payload: { slotId: 'headline', stateId: 'breaking-headline' },
        },
      },
      {
        revision: 3,
        command: {
          kind: 'action',
          actionId: 'transition.take',
          payload: { slotId: 'bug', stateId: 'channel-logo' },
        },
      },
      {
        revision: 4,
        command: {
          kind: 'action',
          actionId: 'transition.out',
          payload: { slotId: 'headline' },
        },
      },
    ]);
  });

  it('rejects an incorrect graphic, lane, template or missing action without appending a cue', async () => {
    const { editor, host } = await setup();
    await publish(editor, streamDeckSet);
    const port = Number(new URL(editor).port);
    const headline = {
      graphicId: 'news-package',
      slotId: 'headline',
      stateId: 'regular-headline',
    };
    await expect(runTransport('take-template', port)).rejects.toThrow('Select a target');
    await expect(
      runTransport('take-lane-out', port, { ...headline, graphicId: 'other-news-package' }),
    ).rejects.toThrow('Select a target');
    await expect(
      runTransport('take-lane-out', port, { ...headline, slotId: 'removed-lane' }),
    ).rejects.toThrow('Select a lane');
    for (const stateId of [undefined, '', 'channel-logo', 'removed-template']) {
      await expect(runTransport('take-template', port, { ...headline, stateId })).rejects.toThrow(
        'Select a template',
      );
    }
    expect(host.readStudioState().commands).toEqual([autoplay]);

    await publish(editor, {
      ...streamDeckSet,
      manifest: {
        ...streamDeckSet.manifest,
        customActions: streamDeckSet.manifest.customActions.filter(
          ({ id }) => id !== 'transition.out',
        ),
      },
    });
    await expect(runTransport('take-lane-out', port, headline)).rejects.toThrow(
      'does not expose this transition action',
    );
    expect(host.readStudioState().commands).toEqual([autoplay]);
    await runTransport('take-template', port, headline);
    expect(host.readStudioState().revision).toBe(2);
  });

  it('rejects stale hardware selections after the same set publishes a replacement package', async () => {
    const { editor, host } = await setup();
    await publish(editor, streamDeckSet);
    const port = Number(new URL(editor).port);
    const { graphicId, publicationId, manifestUrl } = await loadTransitionTargets(port);
    const selection = { graphicId, publicationId, manifestUrl, slotId: 'headline' };
    const replacement = await publish(editor, {
      ...streamDeckSet,
      mainJs: `${streamDeckSet.mainJs}\n// Updated package for the same set.`,
    });
    expect(replacement.publicationId).not.toBe(publicationId);

    await expect(runTransport('take-lane-out', port, selection)).rejects.toThrow(
      'The published graphic changed.',
    );
    await expect(
      runTransport('take-lane-out', port, {
        ...selection,
        publicationId: replacement.publicationId,
      }),
    ).rejects.toThrow('The published graphic changed.');
    expect(host.readStudioState().commands).toEqual([autoplay]);

    const { manifestUrl: freshUrl } = await loadTransitionTargets(port);
    await runTransport('take-lane-out', port, {
      ...selection,
      publicationId: replacement.publicationId,
      manifestUrl: freshUrl,
    });
    expect(host.readStudioState().revision).toBe(2);
  });

  it('updates discovered choices on publication changes without reacting to mode and cue events', async () => {
    const { editor } = await setup();
    const port = Number(new URL(editor).port);
    const controller = new AbortController();
    const updates: TransitionTargetUpdate[] = [];
    const watch = watchTransitionTargets(port, (update) => updates.push(update), controller.signal);
    try {
      await vi.waitFor(() =>
        expect(updates.map(({ status }) => status)).toEqual(['loading', 'unavailable']),
      );
      const first = await publish(editor, streamDeckSet);
      await vi.waitFor(() =>
        expect(updates.at(-1)).toMatchObject({
          status: 'ready',
          targets: { publicationId: first.publicationId, graphicName: 'News Package' },
        }),
      );

      expect((await post(editor + 'api/shared-playout/mode', { syncViewers: false })).status).toBe(
        200,
      );
      await runTransport('take-lane-out', port, { graphicId: 'news-package', slotId: 'headline' });
      const second = await publish(editor, {
        ...streamDeckSet,
        manifest: { ...streamDeckSet.manifest, name: 'Updated News Package' },
      });
      await vi.waitFor(() =>
        expect(updates.at(-1)).toMatchObject({
          status: 'ready',
          targets: { publicationId: second.publicationId, graphicName: 'Updated News Package' },
        }),
      );
      expect(updates.map(({ status }) => status)).toEqual([
        'loading',
        'unavailable',
        'loading',
        'ready',
        'loading',
        'ready',
      ]);
    } finally {
      controller.abort();
      await watch;
    }
  });

  it('reconnects after a lost publication stream and stops cleanly on abort', async () => {
    const { editor, host } = await setup();
    const { publicationId } = await publish(editor, streamDeckSet);
    const port = Number(new URL(editor).port);
    const controller = new AbortController();
    const updates: TransitionTargetUpdate[] = [];
    const watch = watchTransitionTargets(port, (update) => updates.push(update), controller.signal);
    try {
      await vi.waitFor(() => expect(updates.at(-1)).toMatchObject({ status: 'ready' }));
      host.disconnectClients();
      await vi.waitFor(() => expect(updates.at(-1)).toEqual({ status: 'offline' }));
      await vi.waitFor(
        () => expect(updates.at(-1)).toMatchObject({ status: 'ready', targets: { publicationId } }),
        { timeout: 3000 },
      );
      expect(updates.map(({ status }) => status)).toEqual([
        'loading',
        'ready',
        'offline',
        'loading',
        'ready',
      ]);
    } finally {
      controller.abort();
      await watch;
    }
    expect(updates.at(-1)?.status).toBe('ready');
  });

  it('rejects a lane cue if another command advanced the revision without resending it', async () => {
    const { editor, host } = await setup();
    const { publicationId } = await publish(editor, streamDeckSet);
    const realFetch = globalThis.fetch;
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') {
        const response = await realFetch(editor + 'api/shared-playout/command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publicationId,
            requestId: 'other-operator',
            expectedRevision: 1,
            command: { kind: 'action', actionId: 'transition.out', payload: { slotId: 'bug' } },
          }),
        });
        expect(response.status).toBe(200);
      }
      return realFetch(input, options);
    });
    try {
      await expect(
        runTransport('take-template', Number(new URL(editor).port), {
          graphicId: 'news-package',
          slotId: 'headline',
          stateId: 'regular-headline',
        }),
      ).rejects.toThrow('Playout revision changed.');
      expect(requests.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(
        1,
      );
      expect(host.readStudioState().commands).toEqual([
        autoplay,
        {
          revision: 2,
          command: { kind: 'action', actionId: 'transition.out', payload: { slotId: 'bug' } },
        },
      ]);
    } finally {
      requests.mockRestore();
    }
  });

  it('does not resend a cue if Studio replaces the publication while the cue is sent', async () => {
    const { editor, host } = await setup();
    await publish(editor);
    const realFetch = globalThis.fetch;
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') host.publish(secondPkg);
      return realFetch(input, options);
    });
    try {
      await expect(runTransport('next', Number(new URL(editor).port))).rejects.toThrow(
        'The published graphic changed.',
      );
      expect(requests.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(
        1,
      );
      expect(host.readStudioState().commands).toEqual([autoplay]);
    } finally {
      requests.mockRestore();
    }
  });
});

async function openEvents(url: string, cookie?: string) {
  const response = await fetch(url, cookie ? { headers: { Cookie: cookie } } : {});
  expect(response.headers.get('content-type')).toMatch(/text\/event-stream/);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  return {
    async next() {
      while (!pending.includes('\n\n')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('The event stream closed.');
        pending += decoder.decode(chunk.value, { stream: true });
      }
      const end = pending.indexOf('\n\n');
      const [type, data] = pending.slice(0, end).split('\n');
      pending = pending.slice(end + 2);
      return {
        type: type!.slice('event: '.length),
        data: JSON.parse(data!.slice('data: '.length)),
      };
    },
    close: () => reader.cancel(),
  };
}

describe('shared playout listener changes', () => {
  const loopback = { host: '127.0.0.1', requireDockPairing: true };

  it('keeps the old publication live on bind or preference failure, without exposing the candidate', async () => {
    const { editor, lan, host } = await setup(undefined, 0, { requireDockPairing: false });
    const { dockUrl, publicationId } = await publish(editor);
    const persist = vi.fn(async () => {});
    await expect(
      host.reconfigure({ ...loopback, port: Number(new URL(editor).port) }, persist),
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(persist).not.toHaveBeenCalled();

    const probe = createServer();
    const pending = new URL(await listen(probe));
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const next = { ...loopback, port: Number(pending.port) };
    await expect(
      host.reconfigure(next, async () => {
        expect((await fetch(new URL('/preview/state', pending))).status).toBe(503);
        expect((await fetch(dockUrl + 'state')).status).toBe(200);
        throw new Error('Read-only preferences');
      }),
    ).rejects.toThrow('Read-only preferences');
    expect(host.origin().href).toBe(lan);
    expect(await (await fetch(dockUrl + 'state')).json()).toMatchObject({ publicationId });
    await host.reconfigure(next, persist);
    servers.push(host.httpServer);
    expect(host.origin().href).toBe(pending.href);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('checks Dock access again when a write finishes after pairing was enabled', async () => {
    const { host, lan } = await setup(undefined, 0, { requireDockPairing: false });
    const arrived = once(host.httpServer, 'request');
    const write = request(lan + 'dock/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: new URL(lan).origin },
    });
    write.write('{');
    await arrived;
    await host.reconfigure({ ...loopback, port: Number(new URL(lan).port) }, async () => {});
    const result = once(write, 'response');
    write.end('"syncViewers":false}');
    const [response] = await result;
    response.resume();
    expect(response.statusCode).toBe(401);
    expect(host.readStudioState().syncViewers).toBe(true);
  });

  it('revokes unpaired local Dock access immediately without interrupting paired or output streams', async () => {
    const { editor, lan, host } = await setup(undefined, 0, { requireDockPairing: false });
    const { dockUrl, outputUrl } = await publish(editor);
    const { cookie } = await pairBrowser(editor, dockUrl);
    const local = await openEvents(dockUrl + 'events');
    const paired = await openEvents(dockUrl + 'events', cookie);
    const output = await openEvents(outputUrl + 'events');
    const next = { ...loopback, port: Number(new URL(lan).port) };
    try {
      await Promise.all([local.next(), paired.next(), output.next()]);
      await host.reconfigure(next, async () => {});
      await expect(local.next()).rejects.toThrow('The event stream closed');
      expect((await fetch(dockUrl + 'state')).status).toBe(401);
      expect(await (await fetch(dockUrl)).text()).toBe('shared-playout-pair.html');
      const { publicationId } = await publish(editor, secondPkg);
      for (const stream of [paired, output])
        expect(await stream.next()).toMatchObject({ type: 'snapshot', data: { publicationId } });
      await host.reconfigure({ ...next, requireDockPairing: false }, async () => {});
      expect((await fetch(dockUrl + 'state')).status).toBe(200);
    } finally {
      await Promise.all([paired.close(), output.close()]);
    }
  });
});

describe('shared playout host', () => {
  it('shares the same journal between native Studio and LAN with same-origin Studio assets', async () => {
    const { editor, lan } = await setup();
    const api = editor + 'api/shared-playout/';
    const studio = await openEvents(api + 'events');
    const viewer = await openEvents(lan + 'preview/events');
    try {
      expect(await studio.next()).toEqual({
        type: 'snapshot',
        data: {
          publicationId: null,
          manifestUrl: null,
          canControl: true,
          syncViewers: true,
          syncVersion: 0,
          revision: 0,
          commands: [],
          feeds: [],
        },
      });
      await viewer.next();
      const { publicationId, operatorUrl } = await publish(editor);
      const studioState = await studio.next();
      const viewerState = await viewer.next();
      expect(studioState).toMatchObject({
        type: 'snapshot',
        data: { publicationId, canControl: true, revision: 1, commands: [autoplay] },
      });
      expect(studioState.data.manifestUrl).toMatch(
        /^\/api\/shared-playout\/packages\/[A-Za-z0-9_-]{32}\//,
      );
      expect(viewerState).toMatchObject({
        type: 'snapshot',
        data: { publicationId, canControl: false, revision: 1 },
      });
      expect(viewerState.data.manifestUrl.startsWith(lan)).toBe(true);
      expect(await (await fetch(api + 'state')).json()).toEqual(studioState.data);
      const manifest = new URL(studioState.data.manifestUrl, editor);
      const file = await fetch(manifest);
      expect(file.headers.get('access-control-allow-origin')).toBeNull();
      expect(await file.text()).toBe(JSON.stringify(pkg.manifest, null, 2));
      expect(await (await fetch(new URL('main.js', manifest))).text()).toBe(pkg.mainJs);
      expect((await fetch(new URL('%2E%2E%2Fmain.js', manifest))).status).toBe(404);
      expect((await fetch(lan + 'api/shared-playout/state')).status).toBe(404);

      const origin = new URL(editor).origin;
      const command = { kind: 'play', goto: 0 };
      const request = { publicationId, expectedRevision: 1, requestId: 'studio-goto', command };
      expect((await post(api + 'command', request, 'http://other.invalid')).status).toBe(403);
      expect(
        (await post(api + 'command', { ...request, command: { ...command, delta: 1 } }, origin))
          .status,
      ).toBe(400);
      expect(await (await post(api + 'command', request, origin)).json()).toEqual({ revision: 2 });
      const goto = { type: 'command', data: { publicationId, revision: 2, command } };
      expect(await studio.next()).toEqual(goto);
      expect(await viewer.next()).toEqual(goto);

      const stop = { kind: 'stop' };
      expect(
        await (
          await post(operatorUrl + 'command', {
            publicationId,
            expectedRevision: 2,
            requestId: 'operator-stop',
            command: stop,
          })
        ).json(),
      ).toEqual({ revision: 3 });
      const stopped = { type: 'command', data: { publicationId, revision: 3, command: stop } };
      expect(await studio.next()).toEqual(stopped);
      expect(await viewer.next()).toEqual(stopped);
    } finally {
      await Promise.all([studio.close(), viewer.close()]);
    }
  });

  it('keeps the view-only output link on the shared session while viewers are independent', async () => {
    const { editor, lan, host } = await setup();
    const { publicationId, outputUrl, operatorUrl } = await publish(editor);
    expect(outputUrl).toBe(lan + 'output/');
    expect(host.outputEntryUrl().href).toBe(outputUrl);
    const bare = await fetch(lan + 'output', { redirect: 'manual' });
    expect([bare.status, bare.headers.get('location')]).toEqual([307, '/output/']);
    expect(await (await fetch(outputUrl)).text()).toBe('shared-playout.html');
    expect(await (await fetch(outputUrl + 'shared-playout.js')).text()).toBe('shared-playout.js');
    for (const action of ['command', 'mode', 'input'])
      expect((await post(outputUrl + action, {})).status).toBe(403);

    const output = await openEvents(outputUrl + 'events');
    try {
      const shared = { publicationId, canControl: false, syncViewers: true };
      expect(await output.next()).toMatchObject({
        type: 'snapshot',
        data: { ...shared, syncVersion: 0 },
      });
      expect((await post(operatorUrl + 'mode', { syncViewers: false })).status).toBe(200);
      expect(await output.next()).toMatchObject({
        type: 'snapshot',
        data: { ...shared, syncVersion: 1 },
      });
      expect(await (await fetch(outputUrl + 'state')).json()).toMatchObject(shared);
      expect(await (await fetch(lan + 'preview/state')).json()).toMatchObject({
        canControl: false,
        syncViewers: false,
      });

      const command = { kind: 'update', data: { headline: 'On air' } };
      const request = {
        publicationId,
        expectedRevision: 1,
        requestId: 'operator-update',
        command,
      };
      expect(await (await post(operatorUrl + 'command', request)).json()).toEqual({ revision: 2 });
      expect(await output.next()).toEqual({
        type: 'command',
        data: { publicationId, revision: 2, command },
      });
    } finally {
      await output.close();
    }
  });

  it('keeps stored operator-token pages compatible while advertising fixed browser entry points', async () => {
    const key = 'stored-operator-key-0123456789AB';
    const assets = new Map(SHARED_PLAYOUT_ASSET_FILES.map((name) => [name, Buffer.from(name)]));
    const host = createSharedPlayoutHost('127.0.0.1', assets, {}, key);
    hosts.push(host);
    const lan = await listen(host.httpServer);
    const { operatorUrl, dockUrl } = host.entryLinks();
    expect(operatorUrl).toBe(`${lan}control/`);
    expect(dockUrl).toBe(`${lan}dock/`);
    expect(await (await fetch(`${lan}control/${key}/?dock=1`)).text()).toBe('shared-playout.html');
    expect(await (await fetch(`${lan}control/${key}/state`)).json()).toMatchObject({
      canControl: true,
    });
    expect((await fetch(`${lan}control/another-operator-key-0123456789A/?dock=1`)).status).toBe(
      404,
    );
  });

  it('switches connected viewers to each new publication at stable preview and control links', async () => {
    const { editor, lan, host } = await setup();
    const viewerUrl = host.viewerEntryUrl().href;
    const operatorUrl = `${lan}control/${legacyOperatorKey}/`;
    expect(viewerUrl).toBe(lan + 'preview/');
    expect(host.operatorEntryUrl().pathname).toBe('/control/');
    expect(await (await fetch(editor + 'api/shared-playout/status')).json()).toEqual({
      enabled: true,
      viewerUrl,
      outputUrl: lan + 'output/',
      operatorUrl: `${lan}control/`,
      dockUrl: `${lan}dock/`,
      dockPairingRequired: true,
    });
    const waiting = await fetch(viewerUrl);
    expect(waiting.headers.get('cache-control')).toContain('no-store');
    expect(await waiting.text()).toBe('shared-playout.html');

    const viewers = await Promise.all([
      openEvents(viewerUrl + 'events'),
      openEvents(operatorUrl + 'events'),
    ]);
    try {
      const idle = {
        publicationId: null,
        manifestUrl: null,
        syncViewers: true,
        syncVersion: 0,
        revision: 0,
        commands: [],
        feeds: [],
      };
      expect(await viewers[0]!.next()).toEqual({
        type: 'snapshot',
        data: { ...idle, canControl: false },
      });
      expect(await viewers[1]!.next()).toEqual({
        type: 'snapshot',
        data: { ...idle, canControl: true },
      });

      const first = await publish(editor);
      const previous = await viewers[0]!.next();
      expect(previous).toMatchObject({
        type: 'snapshot',
        data: {
          publicationId: first.publicationId,
          canControl: false,
          revision: 1,
          commands: [autoplay],
        },
      });
      expect(await viewers[1]!.next()).toEqual({
        type: 'snapshot',
        data: { ...previous.data, canControl: true },
      });

      const second = await publish(editor, secondPkg);
      expect(first).toMatchObject({ viewerUrl, operatorUrl });
      expect(second).toMatchObject({ viewerUrl, operatorUrl });
      expect(second.publicationId).not.toBe(first.publicationId);
      const latest = await viewers[0]!.next();
      expect(latest).toMatchObject({
        type: 'snapshot',
        data: {
          publicationId: second.publicationId,
          canControl: false,
          revision: 1,
          commands: [autoplay],
        },
      });
      expect(await viewers[1]!.next()).toEqual({
        type: 'snapshot',
        data: { ...latest.data, canControl: true },
      });
      expect(await (await fetch(viewerUrl + 'state')).json()).toEqual(latest.data);
      expect(await (await fetch(new URL('main.js', previous.data.manifestUrl))).text()).toBe(
        pkg.mainJs,
      );
      expect(await (await fetch(new URL('main.js', latest.data.manifestUrl))).text()).toBe(
        secondPkg.mainJs,
      );

      const stale = await post(operatorUrl + 'command', {
        publicationId: first.publicationId,
        requestId: 'before-replacement',
        expectedRevision: 1,
        command: { kind: 'stop' },
      });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({
        publicationId: second.publicationId,
        revision: 1,
      });
      expect((await fetch(lan + 'control/unknown/state')).status).toBe(404);
    } finally {
      await Promise.all(viewers.map((viewer) => viewer.close()));
    }
  });

  it('shares viewer sync mode across Studio and LAN without advancing the command journal', async () => {
    const { editor, lan } = await setup();
    const api = editor + 'api/shared-playout/';
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor);
    const links = [api, viewerUrl, operatorUrl];
    const streams = await Promise.all(links.map((url) => openEvents(url + 'events')));
    const initial = { publicationId, revision: 1, commands: [autoplay] };
    const enabled = { syncViewers: true, syncVersion: 0 };
    const paused = { syncViewers: false, syncVersion: 1 };
    const resumed = { syncViewers: true, syncVersion: 2 };
    try {
      for (const stream of streams)
        expect(await stream.next()).toMatchObject({
          type: 'snapshot',
          data: { ...initial, ...enabled },
        });

      expect((await post(viewerUrl + 'mode', { syncViewers: false })).status).toBe(403);
      expect((await post(lan + 'control/unknown/mode', { syncViewers: false })).status).toBe(404);
      for (const route of [api, operatorUrl]) {
        expect((await post(route + 'mode', { syncViewers: 'false' })).status).toBe(400);
        expect((await post(route + 'mode', { syncViewers: false, revision: 1 })).status).toBe(400);
        expect(
          (await post(route + 'mode', { syncViewers: false }, 'http://other.invalid')).status,
        ).toBe(403);
      }

      expect(
        await (await post(api + 'mode', { syncViewers: false }, new URL(editor).origin)).json(),
      ).toEqual(paused);
      for (const [index, stream] of streams.entries()) {
        const state = await (await fetch(links[index]! + 'state')).json();
        expect(state).toMatchObject({ ...initial, ...paused, canControl: index !== 1 });
        expect(await stream.next()).toEqual({ type: 'snapshot', data: state });
      }

      const operatorMode = operatorUrl + 'mode';
      expect(await (await post(operatorMode, { syncViewers: false })).json()).toEqual(paused);
      expect(
        await (await post(operatorMode, { syncViewers: true }, new URL(lan).origin)).json(),
      ).toEqual(resumed);
      for (const stream of streams)
        expect(await stream.next()).toMatchObject({
          type: 'snapshot',
          data: { ...initial, ...resumed },
        });

      const replacement = await publish(editor, secondPkg);
      for (const stream of streams)
        expect(await stream.next()).toMatchObject({
          type: 'snapshot',
          data: { ...initial, publicationId: replacement.publicationId, ...resumed },
        });
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });

  it('serves exactly the published files and keeps authoring behind a separate listener', async () => {
    const { editor, lan } = await setup();
    const disabled = await listen(createOGrafAuthoringHost().httpServer);
    expect(await (await fetch(disabled + 'api/shared-playout/status')).json()).toEqual({
      enabled: false,
    });
    expect(await (await fetch(editor + 'api/shared-playout/status')).json()).toMatchObject({
      enabled: true,
    });
    expect(
      (await post(editor + 'api/shared-playout/publish', pkg, 'http://other.invalid')).status,
    ).toBe(403);
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor);
    expect(viewerUrl.startsWith(lan)).toBe(true);
    expect(operatorUrl).not.toBe(viewerUrl);
    const page = await fetch(viewerUrl);
    expect(await page.text()).toBe('shared-playout.html');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await (await fetch(viewerUrl + 'ograf-player.js')).text()).toBe('ograf-player.js');
    for (const url of [viewerUrl, operatorUrl]) {
      const style = await fetch(url + 'preview-controls.css');
      expect(style.headers.get('content-type')).toMatch(/text\/css/);
      expect(await style.text()).toBe('preview-controls.css');
      expect(await (await fetch(url + 'shared-input.js')).text()).toBe('shared-input.js');
    }
    expect((await fetch(lan + 'control/unknown/preview-controls.css')).status).toBe(404);
    const state = await (await fetch(viewerUrl + 'state')).json();
    expect(state).toMatchObject({
      publicationId,
      canControl: false,
      revision: 1,
      commands: [autoplay],
    });
    expect(await (await fetch(state.manifestUrl)).text()).toBe(
      JSON.stringify(pkg.manifest, null, 2),
    );
    expect(await (await fetch(new URL('main.js', state.manifestUrl))).text()).toBe(pkg.mainJs);
    const binary = await fetch(new URL('assets/fixture.bin', state.manifestUrl));
    expect([...new Uint8Array(await binary.arrayBuffer())]).toEqual([0, 1, 255]);
    expect((await fetch(new URL('%2E%2E%2Fmain.js', state.manifestUrl))).status).toBe(404);
    expect((await fetch(lan + 's/unknown/package/main.js')).status).toBe(404);
    expect((await fetch(lan + 'api/shared-playout/status')).status).toBe(404);
    expect((await fetch(lan + 'mcp')).status).toBe(404);
    expect((await post(viewerUrl + 'command', { command: { kind: 'play' } })).status).toBe(403);
  });

  it.each(['Studio', 'shared viewer'] as const)(
    'serves seekable package media to the %s',
    async (audience) => {
      const bytes = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
      const { editor } = await setup();
      const { viewerUrl } = await publish(editor, {
        ...pkg,
        resources: [{ path: 'assets/clip.webm', data: bytes.toString('base64'), base64: true }],
      });
      const stateUrl =
        audience === 'Studio' ? `${editor}api/shared-playout/state` : `${viewerUrl}state`;
      const state = await (await fetch(stateUrl)).json();
      const url = new URL('assets/clip.webm', new URL(state.manifestUrl, editor));

      const whole = await fetch(url);
      expect(whole.status).toBe(200);
      expect(whole.headers.get('accept-ranges')).toBe('bytes');
      expect(whole.headers.get('content-type')).toBe('video/webm');
      expect(whole.headers.get('content-length')).toBe(String(bytes.length));
      expect(whole.headers.get('content-range')).toBeNull();
      expect(Buffer.from(await whole.arrayBuffer())).toEqual(bytes);

      for (const range of [undefined, 'bytes=4-7']) {
        const head = await fetch(url, {
          method: 'HEAD',
          headers: range ? { Range: range } : {},
        });
        expect(head.status).toBe(200);
        expect(head.headers.get('accept-ranges')).toBe('bytes');
        expect(head.headers.get('content-type')).toBe('video/webm');
        expect(head.headers.get('content-length')).toBe(String(bytes.length));
        expect(head.headers.get('content-range')).toBeNull();
        expect((await head.arrayBuffer()).byteLength).toBe(0);
      }

      for (const { range, start, end } of [
        { range: 'bytes=0-', start: 0, end: 31 },
        { range: 'bytes=4-7', start: 4, end: 7 },
        { range: 'bytes=24-', start: 24, end: 31 },
        { range: 'bytes=-5', start: 27, end: 31 },
        { range: 'bytes=-100', start: 0, end: 31 },
        { range: 'bytes=28-99', start: 28, end: 31 },
      ]) {
        const partial = await fetch(url, { headers: { Range: range } });
        expect(partial.status, range).toBe(206);
        expect(partial.headers.get('accept-ranges'), range).toBe('bytes');
        expect(partial.headers.get('content-type'), range).toBe('video/webm');
        expect(partial.headers.get('content-length'), range).toBe(String(end - start + 1));
        expect(partial.headers.get('content-range'), range).toBe(`bytes ${start}-${end}/32`);
        expect(Buffer.from(await partial.arrayBuffer()), range).toEqual(
          bytes.subarray(start, end + 1),
        );
      }

      for (const range of ['bytes=32-', 'bytes=20-10', 'bytes=-0']) {
        const unsatisfiable = await fetch(url, { headers: { Range: range } });
        expect(unsatisfiable.status, range).toBe(416);
        expect(unsatisfiable.headers.get('accept-ranges'), range).toBe('bytes');
        expect(unsatisfiable.headers.get('content-range'), range).toBe('bytes */32');
        expect((await unsatisfiable.arrayBuffer()).byteLength, range).toBe(0);
      }

      for (const range of ['bytes=bad', 'items=0-3', 'items=100-200', 'bytes=0-1,5-6']) {
        const fallback = await fetch(url, { headers: { Range: range } });
        expect(fallback.status, range).toBe(200);
        expect(fallback.headers.get('accept-ranges'), range).toBe('bytes');
        expect(fallback.headers.get('content-length'), range).toBe(String(bytes.length));
        expect(fallback.headers.get('content-range'), range).toBeNull();
        expect(Buffer.from(await fallback.arrayBuffer()), range).toEqual(bytes);
      }
      const staleRange = await fetch(url, {
        headers: { Range: 'bytes=4-7', 'If-Range': '"older-file"' },
      });
      expect(staleRange.status).toBe(200);
      expect(staleRange.headers.get('content-range')).toBeNull();
      expect(Buffer.from(await staleRange.arrayBuffer())).toEqual(bytes);
    },
  );

  it('streams live patches and retains only their latest fields outside the command journal', async () => {
    const { editor, lan } = await setup({ maxCommands: 2, maxFeedBytes: 300 });
    const api = editor + 'api/shared-playout/';
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor);
    const streams = await Promise.all(
      [api, viewerUrl, operatorUrl].map((url) => openEvents(url + 'events')),
    );
    const target = { kind: 'graphic' };
    const feed = (data: object) => ({ publicationId, target, data });
    const state = async () => (await fetch(viewerUrl + 'state')).json();
    try {
      for (const stream of streams) await stream.next();
      const first = feed({ headline: 'First', subtitle: 'Keep' });
      expect((await post(lan + 'preview/feed', first)).status).toBe(404);
      expect((await post(operatorUrl + 'feed', first)).status).toBe(404);
      expect((await post(api + 'feed', first, 'http://other.invalid')).status).toBe(403);
      expect((await post(api + 'feed', { ...first, publicationId: 'stale' })).status).toBe(409);
      expect((await post(api + 'feed', feed({ hidden: 'no' }))).status).toBe(400);
      expect((await post(api + 'feed', feed({ headline: 'X'.repeat(300) }))).status).toBe(413);

      const patches = [first, feed({ headline: 'Second' }), feed({ headline: 'Latest' })];
      for (const [index, patch] of patches.entries()) {
        const sequence = index + 1;
        expect(await (await post(api + 'feed', patch)).json()).toEqual({ sequence });
        for (const stream of streams)
          expect(await stream.next()).toEqual({ type: 'feed', data: { ...patch, sequence } });
      }
      expect(await state()).toMatchObject({
        revision: 1,
        commands: [autoplay],
        feeds: [{ ...feed({ headline: 'Latest', subtitle: 'Keep' }), sequence: 3 }],
      });

      for (const syncViewers of [false, true]) {
        await post(api + 'mode', { syncViewers });
        for (const stream of streams)
          expect(await stream.next()).toMatchObject({
            type: 'snapshot',
            data: { syncViewers, revision: 1, feeds: [{ sequence: 3 }] },
          });
      }

      const command = { kind: 'update', data: { headline: 'Manual' } };
      expect(
        await (
          await post(operatorUrl + 'command', {
            publicationId,
            requestId: 'manual',
            expectedRevision: 1,
            command,
          })
        ).json(),
      ).toEqual({ revision: 2 });
      expect(await state()).toMatchObject({
        revision: 2,
        feeds: [{ ...feed({ subtitle: 'Keep' }), sequence: 3 }],
      });
      const late = await openEvents(viewerUrl + 'events');
      try {
        expect(await late.next()).toEqual({ type: 'snapshot', data: await state() });
      } finally {
        await late.close();
      }
      const replacement = await publish(editor, secondPkg);
      expect(await state()).toMatchObject({
        publicationId: replacement.publicationId,
        revision: 1,
        feeds: [],
      });
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });

  it('invalidates scoped feed values on manual lane updates and lifecycle commands', async () => {
    const { editor } = await setup();
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor, coordinatedPkg);
    const feedUrl = editor + 'api/shared-playout/feed';
    const left = { kind: 'slot', slotId: 'left', stateId: 'main' };
    const right = { ...left, slotId: 'right' };
    const writeFeed = (target: object, data = { title: 'Live', body: 'Live body' }) =>
      post(feedUrl, { publicationId, target, data });
    const state = async () => (await fetch(viewerUrl + 'state')).json();
    let revision = 1;
    async function send(command: object) {
      const result = await post(operatorUrl + 'command', {
        publicationId,
        requestId: `revision-${revision}`,
        expectedRevision: revision,
        command,
      });
      expect(await result.json()).toEqual({ revision: ++revision });
    }
    const action = (id: string, payload?: object) =>
      send({ kind: 'action', actionId: `transition.${id}`, payload });

    expect((await writeFeed({ ...left, stateId: 'missing' })).status).toBe(400);
    expect((await writeFeed({ ...left, slotId: 'missing' })).status).toBe(400);
    expect(await (await writeFeed(left)).json()).toEqual({ sequence: 1 });
    expect(await (await writeFeed(right)).json()).toEqual({ sequence: 2 });
    await action('patch', { slotId: 'left', stateId: 'main', data: { title: 'Manual' } });
    expect((await state()).feeds).toMatchObject([
      { target: left, data: { body: 'Live body' } },
      { target: right, data: { title: 'Live', body: 'Live body' } },
    ]);
    expect(Object.keys((await state()).feeds[0].data)).toEqual(['body']);
    await send({ kind: 'update', data: { slots: { right: { data: { body: 'Manual body' } } } } });
    expect((await state()).feeds[1].data).toEqual({ title: 'Live' });
    await send({ kind: 'update', data: { slots: { right: { stateId: 'other' } } } });
    expect((await state()).feeds).toMatchObject([{ target: left }]);

    await action('take', { slotId: 'left', stateId: 'main' });
    expect((await state()).feeds).toEqual([]);
    for (const id of ['out', 'clear']) {
      expect((await writeFeed(left)).status).toBe(200);
      expect((await writeFeed(right)).status).toBe(200);
      await action(id, { slotId: 'left' });
      expect((await state()).feeds).toMatchObject([{ target: right }]);
      await action('clear');
      expect((await state()).feeds).toEqual([]);
    }
    expect((await writeFeed(left)).status).toBe(200);
    await send({ kind: 'stop' });
    expect((await state()).feeds).toEqual([]);
  });

  it('admits a standalone Dock Take once and replays ordinary data and step commands', async () => {
    const { editor } = await setup(undefined, 0, { requireDockPairing: false });
    const { publicationId, dockUrl, viewerUrl } = await publish(editor, {
      ...pkg,
      manifest: { ...pkg.manifest, stepCount: 3 },
    });
    const data = { headline: 'Preview edit' };
    const request = {
      publicationId,
      requestId: 'take',
      expectedRevision: 1,
      command: { kind: 'take', goto: 2, data },
    };
    const send = (body: unknown) => post(dockUrl + 'command', body, new URL(dockUrl).origin);
    const state = async () => (await fetch(viewerUrl + 'state')).json();
    const feed = await post(editor + 'api/shared-playout/feed', {
      publicationId,
      target: { kind: 'graphic' },
      data: { headline: 'Old', subtitle: 'Keep' },
    });
    expect(feed.status).toBe(200);
    const before = await state();
    for (const command of [
      { ...request.command, data: { hidden: 'private' } },
      { ...request.command, goto: -1 },
      { ...request.command, goto: 3 },
      { ...request.command, delta: 1 },
    ])
      expect((await send({ ...request, command })).status).toBe(400);
    expect((await send({ ...request, expectedRevision: 0 })).status).toBe(409);
    expect(await state()).toEqual(before);

    const stream = await openEvents(viewerUrl + 'events');
    try {
      expect(await stream.next()).toEqual({ type: 'snapshot', data: before });
      expect(await (await send(request)).json()).toEqual({ revision: 3 });
      const entries = [
        { revision: 2, command: { kind: 'update', data } },
        { revision: 3, command: { kind: 'play', goto: 2 } },
      ];
      for (const entry of entries)
        expect(await stream.next()).toEqual({ type: 'command', data: { publicationId, ...entry } });
      expect(await (await send(request)).json()).toEqual({ revision: 3 });
      expect((await send({ ...request, command: { ...request.command, data: {} } })).status).toBe(
        409,
      );
      const after = await state();
      expect(after.revision).toBe(3);
      expect(after.commands).toEqual([autoplay, ...entries]);
      expect(after.feeds[0].data).toEqual({ subtitle: 'Keep' });
    } finally {
      await stream.close();
    }
  });

  // Each limit admits the initial play and either one of the two new commands alone.
  it.each([{ maxCommands: 2 }, { maxJournalBytes: 130 }])(
    'keeps both halves of a standalone Take out of a full journal (%o)',
    async (limits) => {
      const { editor } = await setup(limits);
      const { publicationId, operatorUrl, viewerUrl } = await publish(editor);
      const request = {
        publicationId,
        requestId: 'take',
        expectedRevision: 1,
        command: { kind: 'take', goto: 0, data: { headline: 'Hello' } },
      };
      const send = (body: unknown) => post(operatorUrl + 'command', body);
      const state = async () => (await fetch(viewerUrl + 'state')).json();
      const feed = await post(editor + 'api/shared-playout/feed', {
        publicationId,
        target: { kind: 'graphic' },
        data: { headline: 'Keep' },
      });
      expect(feed.status).toBe(200);
      const before = await state();
      expect((await send(request)).status).toBe(409);
      expect(await state()).toEqual(before);
      // The failed request has no receipt. An empty patch needs just one entry.
      expect(
        await (await send({ ...request, command: { ...request.command, data: {} } })).json(),
      ).toEqual({ revision: 2 });
      expect((await state()).commands).toEqual([
        autoplay,
        { revision: 2, command: { kind: 'play', goto: 0 } },
      ]);
    },
  );

  it.each([
    coordinatedPkg,
    {
      plainSet: { activeTemplateId: 'first', templates: [{ ...pkg, id: 'first', name: 'First' }] },
    },
  ])('keeps standalone Take separate from template and lane routing', async (body) => {
    const { editor } = await setup();
    const { publicationId, operatorUrl, viewerUrl } = await publish(editor, body);
    const request = {
      publicationId,
      requestId: 'take',
      expectedRevision: 1,
      command: { kind: 'take', goto: 0, data: {} },
    };
    expect((await post(operatorUrl + 'command', request)).status).toBe(400);
    expect(await (await fetch(viewerUrl + 'state')).json()).toMatchObject({
      revision: 1,
      commands: [autoplay],
    });
  });

  it('fans out one ordered journal and makes stale or duplicated commands safe', async () => {
    const { editor } = await setup();
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor);
    const streams = await Promise.all([
      openEvents(viewerUrl + 'events'),
      openEvents(operatorUrl + 'events'),
    ]);
    try {
      const [view, control] = await Promise.all(streams.map((stream) => stream.next()));
      expect(view).toMatchObject({ type: 'snapshot', data: { canControl: false, revision: 1 } });
      expect(control).toMatchObject({ type: 'snapshot', data: { canControl: true, revision: 1 } });
      const commands = [
        { kind: 'play', delta: 1 },
        { kind: 'update', data: { headline: 'ON AIR' } },
        { kind: 'action', actionId: 'pulse' },
        { kind: 'stop' },
      ];
      for (const [index, command] of commands.entries()) {
        const revision = index + 1;
        const payload = {
          publicationId,
          requestId: `request-${index}`,
          expectedRevision: revision,
          command,
        };
        expect(await (await post(operatorUrl + 'command', payload)).json()).toEqual({
          revision: revision + 1,
        });
        for (const stream of streams)
          expect(await stream.next()).toEqual({
            type: 'command',
            data: { publicationId, revision: revision + 1, command },
          });
      }
      const duplicate = {
        publicationId,
        requestId: 'request-0',
        expectedRevision: 1,
        command: commands[0],
      };
      expect(await (await post(operatorUrl + 'command', duplicate)).json()).toEqual({
        revision: 2,
      });
      expect(
        (await post(operatorUrl + 'command', { ...duplicate, command: commands[1] })).status,
      ).toBe(409);
      expect(
        (await post(operatorUrl + 'command', { ...duplicate, requestId: 'stale' })).status,
      ).toBe(409);
      const late = await openEvents(viewerUrl + 'events');
      try {
        const state = await (await fetch(viewerUrl + 'state')).json();
        expect(state).toMatchObject({
          revision: 5,
          commands: [
            autoplay,
            ...commands.map((command, index) => ({ revision: index + 2, command })),
          ],
        });
        expect(await late.next()).toEqual({ type: 'snapshot', data: state });
      } finally {
        await late.close();
      }
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });

  it('relays authenticated graphic input in stream order without journaling or replaying it', async () => {
    const { editor, lan } = await setup();
    const api = editor + 'api/shared-playout/';
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor);
    const urls = [api, viewerUrl, operatorUrl];
    const streams = await Promise.all(urls.map((url) => openEvents(url + 'events')));
    const payload = {
      publicationId,
      requestId: 'move',
      clientId: 'studio',
      syncVersion: 0,
      input: { type: 'pointer-move', position: { x: 0.25, y: 0.75 } },
    };
    const click = {
      ...payload,
      requestId: 'click',
      clientId: 'operator',
      input: {
        type: 'click',
        target: { layerId: 'name', slotId: 'headline', stateId: 'standard' },
        position: { x: 0.5, y: 0.5 },
      },
    };
    try {
      for (const stream of streams) await stream.next();
      expect((await post(viewerUrl + 'input', payload)).status).toBe(403);
      expect((await post(lan + 'control/unknown/input', payload)).status).toBe(404);
      for (const url of [api, operatorUrl]) {
        expect((await post(url + 'input', payload, 'http://wrong.invalid')).status).toBe(403);
        expect(
          (
            await post(url + 'input', {
              ...payload,
              input: { type: 'pointer-move', position: { x: 1.01, y: 0 } },
            })
          ).status,
        ).toBe(400);
      }
      expect((await post(api + 'input', { ...payload, publicationId: 'stale' })).status).toBe(409);
      expect(await (await post(api + 'input', payload, new URL(editor).origin)).json()).toEqual({
        sequence: 1,
        syncVersion: 0,
      });
      expect(await (await post(api + 'input', payload)).json()).toEqual({
        sequence: 1,
        syncVersion: 0,
      });
      expect(
        (await post(api + 'input', { ...payload, input: { type: 'pointer-leave' } })).status,
      ).toBe(409);
      const feed = { publicationId, target: { kind: 'graphic' }, data: { headline: 'Live' } };
      expect(await (await post(api + 'feed', feed)).json()).toEqual({ sequence: 1 });
      const command = { kind: 'play', goto: 0 };
      const play = await post(api + 'command', {
        publicationId,
        requestId: 'play',
        expectedRevision: 1,
        command,
      });
      expect(await play.json()).toEqual({ revision: 2 });
      expect(await (await post(operatorUrl + 'input', click, new URL(lan).origin)).json()).toEqual({
        sequence: 2,
        syncVersion: 0,
      });

      const entry = (
        request: Pick<typeof payload, 'clientId' | 'syncVersion'> & { input: object },
        sequence: number,
      ) => ({
        type: 'input',
        data: {
          publicationId,
          clientId: request.clientId,
          input: request.input,
          sequence,
          syncVersion: request.syncVersion,
        },
      });
      for (const stream of streams) {
        expect(await stream.next()).toEqual(entry(payload, 1));
        expect(await stream.next()).toEqual({ type: 'feed', data: { ...feed, sequence: 1 } });
        expect(await stream.next()).toEqual({
          type: 'command',
          data: { publicationId, revision: 2, command },
        });
        expect(await stream.next()).toEqual(entry(click, 2));
      }
      const late = await openEvents(viewerUrl + 'events');
      try {
        const state = await (await fetch(viewerUrl + 'state')).json();
        expect(state).toMatchObject({
          revision: 2,
          commands: [autoplay, { revision: 2, command }],
        });
        expect(state).not.toHaveProperty('inputs');
        expect(await late.next()).toEqual({ type: 'snapshot', data: state });
      } finally {
        await late.close();
      }

      await post(api + 'mode', { syncViewers: false });
      expect((await post(operatorUrl + 'input', { ...click, syncVersion: 1 })).status).toBe(409);
      await post(api + 'mode', { syncViewers: true });
      expect((await post(operatorUrl + 'input', click)).status).toBe(409);
      const keyUp = { ...payload, syncVersion: 2, input: { type: 'key-up', key: 'ArrowLeft' } };
      expect(await (await post(api + 'input', keyUp)).json()).toEqual({
        sequence: 3,
        syncVersion: 2,
      });
      for (const stream of streams) {
        expect(await stream.next()).toMatchObject({
          type: 'snapshot',
          data: { syncViewers: false, syncVersion: 1, revision: 2 },
        });
        expect(await stream.next()).toMatchObject({
          type: 'snapshot',
          data: { syncViewers: true, syncVersion: 2, revision: 2 },
        });
        expect(await stream.next()).toEqual(entry(keyUp, 3));
      }
      const replacement = await publish(editor, secondPkg);
      expect((await post(api + 'input', keyUp)).status).toBe(409);
      expect(
        await (
          await post(api + 'input', { ...keyUp, publicationId: replacement.publicationId })
        ).json(),
      ).toEqual({ sequence: 1, syncVersion: 2 });
    } finally {
      await Promise.all(streams.map((stream) => stream.close()));
    }
  });

  it('limits movement separately so pointer floods cannot suppress a key release', async () => {
    const { editor } = await setup({
      inputMoveRate: 0,
      inputMoveBurst: 1,
      inputEdgeRate: 0,
      inputEdgeBurst: 1,
    });
    const { publicationId } = await publish(editor);
    const url = editor + 'api/shared-playout/input';
    const first = {
      publicationId,
      clientId: 'studio',
      requestId: 'first',
      syncVersion: 0,
      input: { type: 'pointer-move', position: { x: 0, y: 1 } },
    };
    expect((await post(url, first)).status).toBe(200);
    expect((await post(url, first)).status).toBe(200);
    expect(
      (await post(url, { ...first, requestId: 'another-client', clientId: 'other' })).status,
    ).toBe(429);
    const released = { ...first, requestId: 'up', input: { type: 'key-up', key: 'ArrowLeft' } };
    expect(await (await post(url, released)).json()).toEqual({ sequence: 2, syncVersion: 0 });
    expect((await post(url, { ...released, requestId: 'extra-edge' })).status).toBe(429);
  });

  it('rejects invalid inputs, retains an identical publication and evicts old packages on replacement', async () => {
    const { editor } = await setup({ maxCommands: 2, maxPublications: 1 });
    const url = editor + 'api/shared-playout/publish';
    for (const path of ['../main.js', 'main.js', 'assets/%2e%2e/other']) {
      expect(
        (await post(url, { ...pkg, resources: [{ path, data: '', base64: false }] })).status,
      ).toBe(400);
    }
    const first = await publish(editor);
    const { publicationId, operatorUrl, viewerUrl } = first;
    const firstState = await (await fetch(viewerUrl + 'state')).json();
    const route = operatorUrl + 'command';
    const payload = {
      publicationId,
      requestId: 'take-1',
      expectedRevision: 1,
      command: { kind: 'stop' },
    };
    expect((await post(route, payload, 'http://other.invalid')).status).toBe(403);
    expect(
      (await post(route, { ...payload, command: { kind: 'action', actionId: 'hidden' } })).status,
    ).toBe(400);
    expect(
      (await post(route, { ...payload, command: { kind: 'update', data: { hidden: 'bad' } } }))
        .status,
    ).toBe(400);
    expect(await (await post(route, payload)).json()).toEqual({ revision: 2 });
    const overflow = await post(route, { ...payload, expectedRevision: 2, requestId: 'take-2' });
    expect(overflow.status).toBe(409);
    expect(await (await post(route, payload)).json()).toEqual({ revision: 2 });
    expect(await publish(editor)).toEqual(first);
    expect(await (await fetch(viewerUrl + 'state')).json()).toMatchObject({ revision: 2 });

    const replacement = await publish(editor, secondPkg);
    expect(replacement.publicationId).not.toBe(publicationId);
    expect(replacement).toMatchObject({ operatorUrl, viewerUrl });
    expect((await fetch(firstState.manifestUrl)).status).toBe(404);
    expect(await (await fetch(viewerUrl + 'state')).json()).toMatchObject({
      publicationId: replacement.publicationId,
      revision: 1,
      commands: [autoplay],
    });
  });

  it('updates a coordinated set in place and carries the commands its new package accepts', async () => {
    const { editor } = await setup();
    const { publicationId, viewerUrl, operatorUrl } = await publish(editor, {
      ...coordinatedPkg,
      manifest: {
        ...coordinatedPkg.manifest,
        customActions: [...coordinatedPkg.manifest.customActions, { id: 'pulse', name: 'Pulse' }],
      },
    });
    const state = async () => (await fetch(viewerUrl + 'state')).json();
    let revision = 1;
    async function send(command: object) {
      const result = await post(operatorUrl + 'command', {
        publicationId,
        requestId: `revision-${revision}`,
        expectedRevision: revision,
        command,
      });
      expect(await result.json()).toEqual({ revision: ++revision });
    }
    const take = (slotId: string, stateId: string) =>
      send({ kind: 'action', actionId: 'transition.take', payload: { slotId, stateId } });
    await take('left', 'main');
    await take('right', 'other');
    await send({ kind: 'update', data: { slots: { left: { data: { title: 'Kept' } } } } });
    await send({ kind: 'action', actionId: 'pulse' });
    await send({ kind: 'update', data: { slots: { right: { stateId: 'other' } } } });
    const feed = (slotId: string, stateId: string) =>
      post(editor + 'api/shared-playout/feed', {
        publicationId,
        target: { kind: 'slot', slotId, stateId },
        data: { title: 'Live' },
      });
    expect((await feed('left', 'main')).status).toBe(200);
    expect((await feed('right', 'other')).status).toBe(200);
    const before = await state();

    // The updated set no longer has the "other" state or the pulse action.
    const shorter = { ...lane, properties: { stateId: { type: 'string', enum: ['', 'main'] } } };
    const updated = {
      ...coordinatedPkg,
      replaces: publicationId,
      manifest: {
        ...coordinatedPkg.manifest,
        schema: {
          type: 'object',
          properties: { slots: { type: 'object', properties: { left: shorter, right: shorter } } },
        },
      },
    };
    expect((await publish(editor, updated)).publicationId).toBe(publicationId);
    const after = await state();
    const takeAction = (slotId: string, stateId: string) => ({
      kind: 'action',
      actionId: 'transition.take',
      payload: { slotId, stateId },
    });
    expect(after).toMatchObject({
      publicationId,
      manifestRevision: 7,
      revision: 11,
      syncVersion: before.syncVersion + 1,
      feeds: [{ target: { kind: 'slot', slotId: 'left', stateId: 'main' } }],
    });
    // The right lane showed the removed state, so it is empty instead of back on an earlier one.
    expect(after.commands).toEqual([
      { revision: 7, command: { kind: 'play', delta: 1 } },
      { revision: 8, command: takeAction('left', 'main') },
      { revision: 9, command: takeAction('right', '') },
      {
        revision: 10,
        command: { kind: 'update', data: { slots: { left: { data: { title: 'Kept' } } } } },
      },
      { revision: 11, command: { kind: 'update', data: { slots: { right: { stateId: '' } } } } },
    ]);
    expect(after.manifestUrl).not.toBe(before.manifestUrl);
    expect((await fetch(after.manifestUrl)).status).toBe(200);

    // Without the marker the same package starts a new session, taken in as before.
    const fresh = await publish(editor, { ...updated, replaces: undefined, mainJs: '// new' });
    expect(fresh.publicationId).not.toBe(publicationId);
    expect(await state()).toMatchObject({ revision: 1, commands: [autoplay] });
  });
});
