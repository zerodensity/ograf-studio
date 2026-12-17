import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createSharedPlayoutHost,
  installSharedPlayoutPublishing,
  SHARED_PLAYOUT_ASSET_FILES,
} from './sharedPlayout';

function graphic(id: string) {
  return {
    id,
    name: id,
    manifestFileName: `${id}.ograf.json`,
    manifest: {
      $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json',
      id,
      name: id,
      main: 'main.js',
      supportsRealTime: true,
      supportsNonRealTime: false,
      thumbnails: [{ file: 'assets/thumbnail.png' }],
      schema: { type: 'object', properties: { headline: { type: 'string', default: id } } },
    },
    mainJs: 'export default class extends HTMLElement {}',
    resources: [{ path: 'assets/thumbnail.png', data: 'AAH/', base64: true }],
  };
}
const inventory = (ids = ['a', 'b']) => ({
  plainSet: { activeTemplateId: ids[0]!, templates: ids.map(graphic) },
});
const legacyOperatorKey = 'legacy-test-key'.padEnd(32, 'x');
type State = {
  publicationId: string;
  manifestUrl: string;
  manifestRevision?: number;
  revision: number;
  syncVersion: number;
  commands: Array<{ revision: number; command: unknown }>;
  feeds: unknown[];
  dockTemplates?: {
    id: string;
    activeTemplateId: string;
    templates: Array<{ id: string; name: string; manifestUrl: string; thumbnailUrl?: string }>;
  };
};
const servers: Server[] = [];
const hosts: ReturnType<typeof createSharedPlayoutHost>[] = [];
async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}
async function setup(limits?: Parameters<typeof createSharedPlayoutHost>[2]) {
  const assets = new Map(SHARED_PLAYOUT_ASSET_FILES.map((name) => [name, Buffer.from(name)]));
  const host = createSharedPlayoutHost('127.0.0.1', assets, limits, legacyOperatorKey, {
    requireDockPairing: true,
  });
  hosts.push(host);
  const lan = await listen(host.httpServer);
  const app = express();
  installSharedPlayoutPublishing(app, host);
  const editor = await listen(createServer(app));
  const api = `${editor}api/shared-playout/`;
  return {
    host,
    lan,
    editor,
    api,
    // Retain the legacy capability coverage while adding fixed paired-browser cases below.
    operator: `${lan}control/${legacyOperatorKey}/`,
    fixedOperator: host.operatorEntryUrl().href,
    dock: host.entryLinks().dockUrl,
    viewer: host.viewerEntryUrl().href,
    output: host.outputEntryUrl().href,
  };
}
const post = (url: string, body: unknown, origin?: string) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify(body),
  });
const state = async (url: string, cookie?: string) =>
  (await (
    await fetch(`${url}state`, cookie ? { headers: { Cookie: cookie } } : {})
  ).json()) as State;
async function pairedBrowser(api: string, entry: string) {
  const issued = await post(`${api}pairing-code`, {}, new URL(api).origin);
  expect(issued.status).toBe(200);
  const { code } = (await issued.json()) as { code: string };
  const redeemed = await post(`${entry}pair`, { code }, new URL(entry).origin);
  expect(redeemed.status).toBe(204);
  const cookie = redeemed.headers.get('set-cookie')?.split(';')[0];
  expect(cookie).toBeTruthy();
  return cookie!;
}
const pairedPost = (url: string, body: unknown, cookie: string, origin = new URL(url).origin) =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
  });
async function publish(
  api: string,
  body: ReturnType<typeof inventory> & { replaces?: string } = inventory(),
) {
  const response = await post(`${api}publish`, body);
  expect(response.status).toBe(201);
  return response.json();
}
async function events(url: string) {
  const response = await fetch(url);
  const reader = response.body!.getReader();
  let pending = '';
  const decoder = new TextDecoder();
  return {
    async next() {
      while (!pending.includes('\n\n')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Event stream closed');
        pending += decoder.decode(chunk.value, { stream: true });
      }
      const end = pending.indexOf('\n\n');
      const [type, data] = pending.slice(0, end).split('\n');
      pending = pending.slice(end + 2);
      return { type: type!.slice(7), data: JSON.parse(data!.slice(6)) as State };
    },
    close: () => reader.cancel(),
  };
}
afterEach(async () => {
  for (const host of hosts.splice(0)) host.disconnectClients();
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

describe('shared plain-template inventory', () => {
  it('moves Program, feeds and private catalog links together while keeping Studio subscribed', async () => {
    const { api, operator, viewer, host } = await setup();
    await publish(api);
    const { publicationId } = await state(operator);
    await post(api + 'feed', {
      publicationId,
      target: { kind: 'graphic' },
      data: { headline: 'Live' },
    });
    const before = await state(operator);
    expect(before.feeds).toHaveLength(1);
    const studio = await events(api + 'events');
    const oldViewer = await events(viewer + 'events');
    try {
      const snapshot = await studio.next();
      await oldViewer.next();
      await host.reconfigure(
        { host: '127.0.0.1', port: 0, requireDockPairing: true },
        async () => {},
      );
      servers.push(host.httpServer);
      await expect(oldViewer.next()).rejects.toThrow();
      expect(await state(api)).toEqual(snapshot.data);
      const newOperator = new URL(new URL(operator).pathname, host.origin()).href;
      const after = await state(newOperator);
      expect(after).toMatchObject({
        publicationId,
        revision: before.revision,
        commands: before.commands,
        feeds: before.feeds,
        manifestUrl: new URL(new URL(before.manifestUrl).pathname, host.origin()).href,
        dockTemplates: { id: before.dockTemplates!.id, activeTemplateId: 'a' },
      });
      const candidate = after.dockTemplates!.templates[1]!;
      expect(candidate.manifestUrl.startsWith(newOperator)).toBe(true);
      expect((await fetch(after.manifestUrl)).status).toBe(200);
      expect((await fetch(candidate.thumbnailUrl!)).status).toBe(200);
      await post(newOperator + 'command', {
        publicationId,
        requestId: 'moved',
        expectedRevision: before.revision,
        command: { kind: 'stop' },
      });
      expect(await studio.next()).toMatchObject({ type: 'command', data: { publicationId } });
    } finally {
      await studio.close();
    }
  });

  it('protects native candidate modules, resources and images under both fixed paired roots', async () => {
    const { api, fixedOperator, dock, viewer, output } = await setup();
    await publish(api);
    const cookie = await pairedBrowser(api, fixedOperator);
    for (const entry of [fixedOperator, dock]) {
      expect((await fetch(entry + 'state')).status).toBe(401);
      const pairedState = await state(entry, cookie);
      expect(pairedState.dockTemplates?.templates).toHaveLength(2);
      const candidate = pairedState.dockTemplates!.templates[1]!;
      expect(candidate.manifestUrl).toContain(`${new URL(entry).pathname}catalog/`);
      expect(candidate.manifestUrl).not.toContain(legacyOperatorKey);
      for (const url of [
        candidate.manifestUrl,
        new URL('main.js', candidate.manifestUrl).href,
        candidate.thumbnailUrl!,
      ]) {
        expect((await fetch(url)).status).toBe(401);
        expect((await fetch(url, { headers: { Cookie: cookie } })).status).toBe(200);
      }
    }
    for (const entry of [viewer, output]) {
      const publicState = await state(entry, cookie);
      expect(publicState).not.toHaveProperty('dockTemplates');
      expect(JSON.stringify(publicState)).not.toContain('/catalog/');
    }
  });

  it('takes a native candidate only for a paired same-origin browser at the current revision', async () => {
    const { api, fixedOperator, dock } = await setup();
    await publish(api);
    const cookie = await pairedBrowser(api, dock);
    const before = await state(fixedOperator, cookie);
    const payload = {
      publicationId: before.publicationId,
      expectedRevision: before.revision,
      templateId: 'b',
      data: { headline: 'Paired candidate edit' },
    };
    expect((await post(`${dock}take-template`, payload, new URL(dock).origin)).status).toBe(401);
    expect((await pairedPost(`${dock}take-template`, payload, cookie, '')).status).toBe(403);
    expect(
      (await pairedPost(`${dock}take-template`, payload, cookie, 'http://elsewhere.invalid'))
        .status,
    ).toBe(403);
    expect(await state(fixedOperator, cookie)).toEqual(before);
    const response = await pairedPost(`${dock}take-template`, payload, cookie);
    expect(response.status).toBe(200);
    const receipt = (await response.json()) as { publicationId: string; revision: number };
    expect(receipt.publicationId).toBe(before.publicationId);
    expect(receipt.revision).toBeGreaterThan(before.revision);
    const after = await state(fixedOperator, cookie);
    expect(after.dockTemplates?.activeTemplateId).toBe('b');
    expect(after.dockTemplates?.id).toBe(before.dockTemplates?.id);
    expect(after.manifestRevision).toBeGreaterThan(before.manifestRevision!);
    expect(
      after.commands.some((entry) =>
        JSON.stringify(entry.command).includes('Paired candidate edit'),
      ),
    ).toBe(true);
    expect((await pairedPost(`${fixedOperator}take-template`, payload, cookie)).status).toBe(409);
    const current = { ...payload, expectedRevision: after.revision };
    expect(
      (
        await pairedPost(
          `${fixedOperator}take-template`,
          { ...current, templateId: 'missing' },
          cookie,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await pairedPost(
          `${fixedOperator}take-template`,
          { ...current, data: { privateField: 'hidden' } },
          cookie,
        )
      ).status,
    ).toBe(400);
    expect(await state(fixedOperator, cookie)).toEqual(after);
  });

  it('exposes catalog candidates only to authenticated operators and loopback Studio, never public routes', async () => {
    const { api, lan, editor, operator, viewer, output } = await setup();
    await publish(api);
    const privateState = await state(operator);
    expect(privateState.dockTemplates).toMatchObject({
      activeTemplateId: 'a',
      templates: [
        { id: 'a', name: 'a' },
        { id: 'b', name: 'b' },
      ],
    });
    const candidate = privateState.dockTemplates!.templates[1]!;
    expect((await fetch(candidate.manifestUrl)).status).toBe(200);
    expect((await fetch(new URL('main.js', candidate.manifestUrl))).status).toBe(200);
    expect((await fetch(candidate.thumbnailUrl!)).status).toBe(200);
    const parts = new URL(candidate.manifestUrl).pathname.match(
      /\/catalog\/[^/]+\/([^/]+)\/package\/(.+)$/,
    )!;
    for (const path of [parts[2]!, 'main.js', 'assets/thumbnail.png']) {
      expect((await fetch(`${lan}s/${parts[1]}/package/${path}`)).status).toBe(404);
      expect((await fetch(`${api}packages/${parts[1]}/${path}`)).status).toBe(404);
    }
    expect(
      (await fetch(candidate.manifestUrl.replace(/\/control\/[^/]+\//, '/control/wrong/'))).status,
    ).toBe(404);
    for (const url of [viewer, output]) {
      const publicState = await state(url);
      expect(publicState).not.toHaveProperty('dockTemplates');
      expect(JSON.stringify(publicState)).not.toContain('/catalog/');
      expect(publicState.manifestRevision).toBe(1);
      expect((await fetch(publicState.manifestUrl)).status).toBe(200);
    }
    const studio = await state(api);
    const studioCandidate = studio.dockTemplates!.templates[1]!;
    expect(studioCandidate.manifestUrl).toMatch(/^\/api\/shared-playout\/catalog\//);
    expect((await fetch(new URL(studioCandidate.manifestUrl, editor))).status).toBe(200);
    expect((await fetch(new URL(studioCandidate.thumbnailUrl!, editor))).status).toBe(200);
    for (const url of [viewer, output])
      expect(
        (
          await post(`${url}take-template`, {
            publicationId: privateState.publicationId,
            expectedRevision: 1,
            templateId: 'b',
          })
        ).status,
      ).toBe(403);
  });

  it('keeps inventory identity stable and revisions monotonic while replaying only the current package baseline', async () => {
    const { api, operator, viewer } = await setup();
    const original = inventory();
    await publish(api, original);
    const first = await state(operator);
    const { publicationId } = first;
    await post(`${operator}command`, {
      publicationId,
      expectedRevision: 1,
      requestId: 'old-update',
      command: { kind: 'update', data: { headline: 'Old A' } },
    });
    await post(`${api}feed`, {
      publicationId,
      manifestRevision: 1,
      target: { kind: 'graphic' },
      data: { headline: 'Feed A' },
    });
    const operatorEvents = await events(`${operator}events`);
    const viewerEvents = await events(`${viewer}events`);
    try {
      await operatorEvents.next();
      await viewerEvents.next();
      const taken = await post(`${operator}take-template`, {
        publicationId,
        expectedRevision: 2,
        templateId: 'b',
        data: { headline: 'Prepared B' },
      });
      expect(taken.status).toBe(200);
      expect(await taken.json()).toEqual({ publicationId, revision: 4 });
      const changed = await state(operator);
      expect(changed).toMatchObject({
        publicationId,
        manifestRevision: 3,
        revision: 4,
        feeds: [],
        syncVersion: 1,
        dockTemplates: { id: first.dockTemplates!.id, activeTemplateId: 'b' },
      });
      expect(changed.commands).toEqual([
        { revision: 3, command: { kind: 'update', data: { headline: 'Prepared B' } } },
        { revision: 4, command: { kind: 'play', delta: 1 } },
      ]);
      expect(changed.manifestUrl).not.toBe(first.manifestUrl);
      expect((await operatorEvents.next()).data.dockTemplates?.activeTemplateId).toBe('b');
      const broadcast = await viewerEvents.next();
      expect(broadcast.type).toBe('snapshot');
      expect(broadcast.data).toMatchObject({ publicationId, manifestRevision: 3, revision: 4 });
      expect(broadcast.data).not.toHaveProperty('dockTemplates');
      expect(
        (
          await post(`${api}feed`, {
            publicationId,
            manifestRevision: 1,
            target: { kind: 'graphic' },
            data: { headline: 'Late A' },
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await post(`${operator}command`, {
            publicationId,
            expectedRevision: 4,
            requestId: 'stop-b',
            command: { kind: 'stop' },
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await post(`${operator}take-template`, {
            publicationId,
            expectedRevision: 5,
            templateId: 'b',
          })
        ).status,
      ).toBe(200);
      expect(await state(operator)).toMatchObject({
        publicationId,
        manifestRevision: 6,
        revision: 6,
        manifestUrl: changed.manifestUrl,
        commands: [{ revision: 6, command: { kind: 'play', delta: 1 } }],
      });
      // A repeated Studio publication must not undo the operator's selection or reset its journal.
      expect((await publish(api, original)).publicationId).toBe(publicationId);
      expect(await state(operator)).toMatchObject({
        revision: 6,
        dockTemplates: { id: first.dockTemplates!.id, activeTemplateId: 'b' },
      });
    } finally {
      await operatorEvents.close();
      await viewerEvents.close();
    }
  });

  it('preserves Program for invalid, stale, cross-origin and upload-like Take requests', async () => {
    const { api, operator } = await setup();
    await publish(api);
    const before = await state(operator);
    const valid = {
      publicationId: before.publicationId,
      expectedRevision: before.revision,
      templateId: 'b',
    };
    for (const [payload, expected] of [
      [{ ...valid, publicationId: 'stale' }, 409],
      [{ ...valid, expectedRevision: 0 }, 409],
      [{ ...valid, templateId: 'missing' }, 404],
      [{ ...valid, data: { privateField: 'not public' } }, 400],
      [{ ...valid, mainJs: 'unapproved module' }, 400],
    ] as const)
      expect((await post(`${operator}take-template`, payload)).status).toBe(expected);
    expect((await post(`${operator}take-template`, valid, 'http://elsewhere.invalid')).status).toBe(
      403,
    );
    expect(
      (
        await post(
          `${operator.replace(/\/control\/[^/]+\//, '/control/wrong/')}take-template`,
          valid,
        )
      ).status,
    ).toBe(404);
    expect(await state(operator)).toEqual(before);
    const invalidSet = inventory();
    invalidSet.plainSet.templates[1]!.resources.push({
      path: '../bad.png',
      data: 'AA==',
      base64: true,
    });
    expect((await post(`${api}publish`, invalidSet)).status).toBe(400);
    expect(await state(operator)).toEqual(before);
  });

  it('retains a catalog larger than public history and evicts only its public old views', async () => {
    const { api, operator } = await setup({ maxPublications: 1, maxPackageBytes: 32 * 1024 });
    const body = inventory(Array.from({ length: 10 }, (_, index) => `template-${index}`));
    for (const template of body.plainSet.templates)
      template.mainJs = '// shared runtime\n' + 'x'.repeat(16 * 1024);
    await publish(api, body);
    const first = await state(operator);
    expect(first.dockTemplates?.templates).toHaveLength(10);
    expect(
      (
        await post(`${operator}take-template`, {
          publicationId: first.publicationId,
          expectedRevision: 1,
          templateId: 'template-9',
        })
      ).status,
    ).toBe(200);
    expect((await fetch(first.manifestUrl)).status).toBe(404);
    for (const template of first.dockTemplates!.templates)
      expect((await fetch(template.manifestUrl)).status).toBe(200);
    const current = await state(operator);
    expect(
      (
        await post(`${operator}take-template`, {
          publicationId: current.publicationId,
          expectedRevision: current.revision,
          templateId: 'template-0',
        })
      ).status,
    ).toBe(200);
    expect((await fetch(first.dockTemplates!.templates[0]!.manifestUrl)).status).toBe(200);
  });

  it('replaces stale private catalogs, enforces aggregate resources, and returns to ordinary publication mode', async () => {
    const { api, operator } = await setup();
    await publish(api);
    const before = await state(operator);
    const excessive = inventory();
    for (const template of excessive.plainSet.templates)
      template.resources = Array.from({ length: 513 }, (_, index) => ({
        path: `assets/${index}.bin`,
        data: '',
        base64: true,
      }));
    expect((await post(`${api}publish`, excessive)).status).toBe(413);
    expect(await state(operator)).toEqual(before);
    const changed = inventory();
    changed.plainSet.templates[1]!.mainJs += '\n// changed';
    await publish(api, changed);
    const replacement = await state(operator);
    expect(replacement.dockTemplates!.id).not.toBe(before.dockTemplates!.id);
    expect((await fetch(before.dockTemplates!.templates[1]!.manifestUrl)).status).toBe(404);
    const { id: _id, name: _name, ...ordinary } = graphic('ordinary');
    expect((await post(`${api}publish`, ordinary)).status).toBe(201);
    expect(await state(operator)).not.toHaveProperty('dockTemplates');
    expect(await state(operator)).not.toHaveProperty('manifestRevision');
    expect((await fetch(replacement.dockTemplates!.templates[1]!.manifestUrl)).status).toBe(404);
  });

  it('updates the catalog of the open document without touching Program', async () => {
    const { api, operator } = await setup();
    const { publicationId } = await publish(api);
    const command = (expectedRevision: number, body: object) =>
      post(`${operator}command`, {
        publicationId,
        expectedRevision,
        requestId: `request-${expectedRevision}`,
        command: body,
      });
    expect((await command(1, { kind: 'update', data: { headline: 'On air' } })).status).toBe(200);
    expect((await command(2, { kind: 'stop' })).status).toBe(200);
    expect(
      (
        await post(`${api}feed`, {
          publicationId,
          manifestRevision: 1,
          target: { kind: 'graphic' },
          data: { headline: 'Live' },
        })
      ).status,
    ).toBe(200);
    const before = await state(operator);
    const operatorEvents = await events(`${operator}events`);
    try {
      await operatorEvents.next();
      const grown = inventory(['a', 'b', 'c']);
      grown.plainSet.activeTemplateId = 'c';
      grown.plainSet.templates[1]!.name = 'Renamed';
      expect((await publish(api, { replaces: publicationId, ...grown })).publicationId).toBe(
        publicationId,
      );
      const after = await state(operator);
      // Program is the same package at the same revision, taken out as the operator left it.
      expect(after).toMatchObject({
        publicationId,
        manifestUrl: before.manifestUrl,
        manifestRevision: before.manifestRevision,
        revision: before.revision,
        syncVersion: before.syncVersion,
        commands: before.commands,
        feeds: before.feeds,
      });
      expect(after.dockTemplates!.id).not.toBe(before.dockTemplates!.id);
      expect(after.dockTemplates).toMatchObject({
        activeTemplateId: 'a',
        templates: [{ id: 'a' }, { id: 'b', name: 'Renamed' }, { id: 'c' }],
      });
      expect(after.dockTemplates!.templates[0]!.manifestUrl.split('/package/')[1]).toBe(
        before.dockTemplates!.templates[0]!.manifestUrl.split('/package/')[1],
      );
      const broadcast = await operatorEvents.next();
      expect(broadcast.type).toBe('snapshot');
      expect(broadcast.data.dockTemplates!.templates).toHaveLength(3);
      expect((await command(before.revision, { kind: 'play', delta: 1 })).status).toBe(200);
    } finally {
      await operatorEvents.close();
    }
  });

  it('replaces an edited Program template in place and keeps a removed one on Program', async () => {
    const { api, operator } = await setup();
    const { publicationId } = await publish(api);
    const sent = await post(`${operator}command`, {
      publicationId,
      expectedRevision: 1,
      requestId: 'headline',
      command: { kind: 'update', data: { headline: 'On air' } },
    });
    expect(sent.status).toBe(200);
    await post(`${api}feed`, {
      publicationId,
      manifestRevision: 1,
      target: { kind: 'graphic' },
      data: { headline: 'Live' },
    });
    const before = await state(operator);

    const edited = inventory(['a', 'b', 'c']);
    edited.plainSet.templates[0]!.mainJs += '\n// edited';
    await publish(api, { replaces: publicationId, ...edited });
    const replaced = await state(operator);
    expect(replaced).toMatchObject({
      publicationId,
      manifestRevision: 3,
      revision: 4,
      syncVersion: before.syncVersion + 1,
      commands: [
        { revision: 3, command: { kind: 'play', delta: 1 } },
        { revision: 4, command: { kind: 'update', data: { headline: 'On air' } } },
      ],
      feeds: [{ target: { kind: 'graphic' }, data: { headline: 'Live' } }],
      dockTemplates: { activeTemplateId: 'a' },
    });
    expect(replaced.manifestUrl).not.toBe(before.manifestUrl);
    expect(
      (
        await post(`${operator}command`, {
          publicationId,
          expectedRevision: 2,
          requestId: 'late',
          command: { kind: 'stop' },
        })
      ).status,
    ).toBe(409);

    await publish(api, { replaces: publicationId, ...inventory(['b', 'c']) });
    const removed = await state(operator);
    expect(removed).toMatchObject({
      publicationId,
      manifestUrl: replaced.manifestUrl,
      revision: 4,
      commands: replaced.commands,
      dockTemplates: { activeTemplateId: 'a', templates: [{ id: 'b' }, { id: 'c' }] },
    });
    expect((await fetch(removed.manifestUrl)).status).toBe(200);
    const taken = await post(`${operator}take-template`, {
      publicationId,
      expectedRevision: 4,
      templateId: 'c',
    });
    expect(taken.status).toBe(200);
    expect((await state(operator)).dockTemplates).toMatchObject({ activeTemplateId: 'c' });
  });

  it('starts a new session when the update names a publication that is no longer current', async () => {
    const { api, operator } = await setup();
    const { publicationId } = await publish(api);
    const other = await publish(api, inventory(['x', 'y']));
    expect(other.publicationId).not.toBe(publicationId);
    const late = await publish(api, { replaces: publicationId, ...inventory(['a', 'b', 'c']) });
    expect(late.publicationId).not.toBe(other.publicationId);
    expect(await state(operator)).toMatchObject({
      publicationId: late.publicationId,
      revision: 1,
      commands: [{ revision: 1, command: { kind: 'play', delta: 1 } }],
      dockTemplates: { activeTemplateId: 'a' },
    });
  });
});
