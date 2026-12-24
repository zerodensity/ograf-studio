import { describe, expect, it, vi } from 'vitest';
import { assertEditorTransferFits, EditorTransport } from './editorTransport';

function pair() {
  const left: string[] = [],
    right: string[] = [],
    errors: string[] = [];
  const from = new EditorTransport(
    (m) => left.push(m),
    (msg) => errors.push(msg),
  );
  const to = new EditorTransport(
    (m) => right.push(m),
    (msg) => errors.push(msg),
  );
  const drain = () => {
    const incoming: unknown[] = [],
      outgoing: unknown[] = [];
    while (left.length || right.length) {
      if (left.length) {
        const value = to.receive(left.shift()!);
        if (value) incoming.push(value);
      }
      if (right.length) {
        const value = from.receive(right.shift()!);
        if (value) outgoing.push(value);
      }
    }
    return { incoming, outgoing };
  };
  return { from, to, errors, left, right, drain };
}

describe('Studio WebSocket transfers', () => {
  it('preserves the normal protocol for small messages and deduplicates resource values without rewriting user strings', () => {
    const { from, to, left, right, errors } = pair();
    from.send({ type: 'heartbeat.result' });
    expect(left.shift()).toBe('{"type":"heartbeat.result"}');
    const dataUri = 'data:image/png;base64,' + 'a'.repeat(6_940_718);
    const payload = {
      type: 'editor.project',
      project: {
        asset: { dataUri },
        actions: [{ value: dataUri }, { value: dataUri }],
        literal: '\0' + '0',
        nested: { '\0': '\0\0literal' },
        metadata: '🦋'.repeat(170_000),
      },
    };
    expect(JSON.stringify(payload).length).toBeGreaterThan(16 * 1024 * 1024);
    expect(from.send(payload)).toBe(true);
    let received: unknown,
      bytes = 0;
    while (left.length) {
      expect(left).toHaveLength(1);
      const raw = left.shift()!;
      const size = new TextEncoder().encode(raw).length;
      expect(size).toBeLessThan(2 * 1024 * 1024);
      bytes += size;
      received = to.receive(raw);
      if (to.receiving) expect(received).toBeUndefined();
      from.receive(right.shift()!);
    }
    expect(bytes).toBeLessThan(8 * 1024 * 1024);
    expect(received).toEqual(payload);
    expect(errors).toEqual([]);
  });
  it('orders logical messages and permits simultaneous transfers in both directions', () => {
    const { from, to, left, right, errors, drain } = pair();
    const request = { type: 'capture.request', data: '💡'.repeat(400000) };
    const value = { type: 'template-set.result', data: '0'.repeat(710000) };
    from.send(request);
    to.send(value);
    from.send({ type: 'next' });
    to.send({ type: 'done' });
    expect(left).toHaveLength(1);
    expect(right).toHaveLength(1);
    expect(drain()).toEqual({
      incoming: [request, { type: 'next' }],
      outgoing: [value, { type: 'done' }],
    });
    expect(errors).toEqual([]);
  });
  it('discards partial data on disconnect and rejects a continuation on a different socket', () => {
    const { from, to, left, right } = pair();
    from.send({ type: 'editor.hello', value: 'x'.repeat(810000) });
    expect(to.receive(left.shift()!)).toBeUndefined();
    expect(to.receiving).toBe(true);
    to.dispose();
    expect(to.receiving).toBe(false);
    from.receive(right.shift()!);
    const next = pair();
    expect(next.to.receive(left.shift()!)).toBeUndefined();
    expect(next.errors[0]).toMatch(/out-of-order/i);
    from.dispose();
  });
  it('rejects invalid acknowledgements, excessive transfers and invalid references', () => {
    const one = pair();
    one.from.send({ value: 'a'.repeat(300000) });
    one.from.receive(JSON.stringify({ type: 'bridge.ack', offset: 1, id: 1 }));
    expect(one.errors[0]).toMatch(/acknowledgement/);
    expect(one.left).toHaveLength(1);
    const bad = pair();
    bad.to.receive(
      JSON.stringify({
        type: 'bridge.part',
        id: 1,
        length: 200 * 1024 * 1024,
        offset: 0,
        data: 'x',
      }),
    );
    expect(bad.errors[0]).toMatch(/invalid/i);
    const invalid = pair(),
      data = '[]\n' + JSON.stringify({ value: '\0' + '3' });
    invalid.to.receive(
      JSON.stringify({ type: 'bridge.part', id: 1, length: data.length, offset: 0, data }),
    );
    expect(invalid.errors[0]).toMatch(/reference/);
  });
  it('coalesces unsent UI snapshots without crossing a command or replacing a confirmation', () => {
    const { from, drain } = pair();
    const snapshot = (name: string) => ({ type: 'editor.project', name });
    const large = snapshot('a'.repeat(600000));
    const command = { type: 'chat.send' };
    const confirmation = { ...snapshot('confirmed'), resolveRevision: 1 };
    for (const item of [
      large,
      snapshot('first'),
      snapshot('second'),
      command,
      confirmation,
      snapshot('last'),
    ])
      expect(from.send(item)).toBe(true);
    expect(drain().incoming).toEqual([
      large,
      snapshot('second'),
      command,
      confirmation,
      snapshot('last'),
    ]);
  });
  it('refuses an over-budget expanded message before sending the first part', () => {
    const { from, left, errors } = pair();
    const data = 'data:image/png;base64,' + 'a'.repeat(1024 * 1024);
    const message = { assets: Array(129).fill(data) };
    expect(() => assertEditorTransferFits(message)).toThrow(/128 MiB/);
    expect(from.send(message)).toBe(false);
    expect(left).toHaveLength(0);
    expect(errors[0]).toMatch(/128 MiB/);
  });
  it('discards a partial transfer if another tab takes ownership', () => {
    const { from, to, left, errors } = pair();
    from.send({ value: 'x'.repeat(500000) });
    to.receive(left.shift()!);
    const replaced = { type: 'editor.replaced', message: 'New tab' };
    expect(to.receive(JSON.stringify(replaced))).toEqual(replaced);
    expect(to.receiving).toBe(false);
    expect(errors).toHaveLength(0);
    from.dispose();
  });
  it('times out an incomplete transfer without delivering the next message', () => {
    vi.useFakeTimers();
    try {
      const { from, to, errors, left } = pair();
      from.send({ value: 'a'.repeat(500000) });
      to.receive(left.shift()!);
      from.send({ type: 'editor.ack' });
      vi.advanceTimersByTime(31000);
      expect(errors).toHaveLength(2);
      expect(left).toHaveLength(0);
      expect(to.receiving).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
