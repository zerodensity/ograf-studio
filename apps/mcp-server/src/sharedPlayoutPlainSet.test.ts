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
  const host = createSharedPlayoutHost('127.0.0.1', assets, limits);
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
    operator: host.operatorEntryUrl().href,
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
const state = async (url: string) => (await (await fetch(`${url}state`)).json()) as State;
async function publish(api: string, body = inventory()) {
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
});
