import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { expect, it } from 'vitest';
import { createComponentGraphContext, createProject } from '@ograf-editor/scene-model';
import {
  EDITOR_TRANSFER_CAPABILITY,
  EditorTransport,
} from '@ograf-editor/agent-tools/editor-transport';
import { createOGrafAuthoringHost } from './index';

const projectA = createProject({ name: 'First' }),
  projectB = createProject({ name: 'Second' });
function snapshot(project: typeof projectA) {
  const templateId = project === projectA ? 'a' : 'b';
  return {
    project,
    componentGraphContext: createComponentGraphContext(project.id, ['a', 'b'], null, []),
    selection: { setId: 'pair', templateId },
  };
}
async function createHost() {
  const host = createOGrafAuthoringHost();
  await new Promise<void>((resolve) => host.httpServer.listen(0, '127.0.0.1', resolve));
  const port = (host.httpServer.address() as AddressInfo).port;
  let socket: WebSocket;
  const session = host.workspace.get('editor');
  async function connect() {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.close();
      await once(socket, 'close');
    }
    socket = new WebSocket('ws://127.0.0.1:' + port + '/editor');
    const current = socket;
    const responses: Array<{ type: string; revision?: number }> = [];
    const peer = new EditorTransport(
      (data) => current.send(data),
      (reason) => {
        throw new Error(reason);
      },
    );
    current.on('message', (raw) => {
      const message = peer.receive(raw.toString()) as
        { type: string; requestId?: string } | undefined;
      if (!message) return;
      if (message.type === 'heartbeat.request')
        peer.send({ type: 'heartbeat.result', requestId: message.requestId });
      else responses.push(message);
    });
    current.on('close', () => peer.dispose());
    await once(current, 'open');
    const send = (message: object) => peer.send(message);
    return {
      send,
      responses,
      current,
      async hello(project: typeof projectA, lastRevision?: number, clientId = 'tab-a') {
        send({
          type: 'editor.hello',
          capabilities: [EDITOR_TRANSFER_CAPABILITY, 'template-sets-v1'],
          clientId,
          lastRevision,
          ...snapshot(project),
        });
        await expect.poll(() => responses.length).toBeGreaterThan(0);
      },
    };
  }
  return {
    connect,
    session,
    host,
    async dispose() {
      socket?.terminate();
      await host.closeMcp();
      await new Promise<void>((resolve) => host.httpServer.close(() => resolve()));
    },
  };
}

it('keeps the last complete project through an interruption and admits the returning tab’s selected template', async () => {
  const server = await createHost();
  try {
    const first = await server.connect();
    await first.hello(projectA);
    expect(first.responses[0]).toMatchObject({ type: 'editor.ack', revision: 0 });
    // Send only the first part, then lose the connection before it can be committed.
    first.current.removeAllListeners('message');
    const ack = once(first.current, 'message');
    first.current.send(
      JSON.stringify({
        type: 'bridge.part',
        id: 10,
        offset: 0,
        length: 600000,
        data: 'x'.repeat(256 * 1024),
      }),
    );
    expect(JSON.parse((await ack)[0].toString())).toMatchObject({ type: 'bridge.ack', id: 10 });
    expect(server.host.bridge.health.responsive).toBe(false);
    expect(server.session.snapshot().project.id).toBe(projectA.id);
    const next = await server.connect();
    expect(() => server.session.reset(projectB, 0)).toThrow(/synchronizing/);
    await next.hello(projectB, 0);
    expect(next.responses[0]).toMatchObject({ type: 'editor.ack', revision: 1 });
    expect(server.session.snapshot().project.id).toBe(projectB.id);
    expect(next.responses.some((r) => r.type === 'project.replace')).toBe(false);
  } finally {
    await server.dispose();
  }
});

it('never resolves a set conflict by replacing the selected member or accepting an unconfirmed echo', async () => {
  const server = await createHost();
  try {
    const first = await server.connect();
    await first.hello(projectA);
    first.current.close();
    await once(first.current, 'close');
    const changed = structuredClone(projectA);
    changed.name = 'Newer server edit';
    server.session.reset(changed, 0);
    const next = await server.connect();
    await next.hello(projectB, 0);
    expect(next.responses[0]).toMatchObject({ type: 'editor.conflict', revision: 1 });
    expect(server.host.bridge.health.certificationReady).toBe(false);
    next.send({ type: 'editor.project', ...snapshot(projectB) });
    await expect.poll(() => next.responses.at(-1)?.type).toBe('editor.error');
    expect(server.session.snapshot().project.name).toBe(changed.name);
    next.send({ type: 'editor.project', ...snapshot(projectB), resolveRevision: 1 });
    await expect.poll(() => next.responses.at(-1)?.type).toBe('editor.ack');
    expect(server.session.snapshot().project.id).toBe(projectB.id);
  } finally {
    await server.dispose();
  }
});

it('rejects a mismatched member before storing it and requests a current snapshot after a command timeout', async () => {
  const server = await createHost();
  try {
    const first = await server.connect();
    await first.hello(projectA);
    first.send({ type: 'editor.project', ...snapshot(projectA), project: projectB });
    await expect.poll(() => first.responses.at(-1)?.type).toBe('editor.error');
    expect(server.session.snapshot().project.id).toBe(projectA.id);
    first.send({ type: 'editor.project', ...snapshot(projectA) });
    await expect.poll(() => first.responses.at(-1)?.type).toBe('editor.ack');
    await expect(
      server.host.bridge.requestTemplateSet(
        {
          action: 'command',
          expectedRevision: 'set:1',
          operation: { type: 'activate_template', templateId: 'b' },
        },
        100,
      ),
    ).rejects.toThrow(/timed out/);
    await expect.poll(() => first.responses.at(-1)?.type).toBe('editor.resync');
    expect(() => server.session.reset(projectA, 0)).toThrow(/waiting for/i);
    first.send({ type: 'editor.project', ...snapshot(projectB) });
    await expect.poll(() => server.session.snapshot().project.id).toBe(projectB.id);
  } finally {
    await server.dispose();
  }
});
