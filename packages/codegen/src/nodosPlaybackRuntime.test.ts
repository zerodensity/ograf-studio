import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';

type Values = Record<string, unknown>;
type Controls = {
  show?: string;
  step?: string;
  template?: string;
  lanes?: { pin: string }[];
  actions?: { pin: string; id: string; slotId?: string; templateIndex?: number }[];
};
const submit = { pin: 'Trigger', id: 'flash' };
const member = (inputs: string[], stepCount = 1) => ({
  inputs,
  wrapped: {},
  exposure: {},
  stepCount,
});
const programme = { pin: 'Programme', slotId: 'programme', states: ['equal', 'wide'] };
const crawl = { pin: 'Ticker', slotId: 'ticker', states: ['news'] };
const single = { mode: 'single', stepCount: 3, show: 'Show', step: 'Step' };
const independent = {
  ...single,
  mode: 'independent',
  template: 'Template',
  members: [member(['Title', 'DataA'], 3), member(['Title', 'DataB'], 2), member(['Title'])],
};
const coordinated = { mode: 'coordinated', lanes: [programme, crawl] };
const source = readFileSync(new URL('./nodosInputRuntime.js', import.meta.url), 'utf8');

function harness(controls: Values & Controls, initial: Values = {}) {
  const playback = { startOnAir: false, lanes: [], actions: [], ...controls };
  const inputs = [
    controls.show,
    controls.template,
    controls.step,
    'DataA',
    'DataB',
    'Title',
    'slots',
    ...playback.lanes.map(({ pin }) => pin),
    ...playback.actions.map(({ pin }) => pin),
  ]
    .filter(Boolean)
    .map((name) => ({ name, type: 'string' }));
  type Listener = (values: Values) => unknown;
  let receive!: Listener;
  const unsubscribe = vi.fn();
  const report = vi.fn();
  const binding = new Function('window', source + ';return createNodosInputBinding;')({
    nodos: {
      onData(cb: Listener) {
        receive = cb;
        return unsubscribe;
      },
    },
  })({ inputs, wrapped: {}, exposure: {}, playback }, initial, report) as {
    start: (target: unknown, load: () => Promise<void>, play: () => void) => Promise<boolean>;
    dispose: () => void;
  };
  const calls: unknown[] = [];
  const target = {
    setOnAir: vi.fn((_visible: boolean) => {}),
    selectTemplate: vi.fn(async (index: number) => {
      calls.push(['select', index]);
    }),
    updateAction: vi.fn(async ({ data }: { data: Values }) => {
      calls.push(['data', data]);
    }),
    playAction: vi.fn(async ({ goto }: { goto: number }) => {
      calls.push(['play', goto]);
      return { statusCode: 200, statusMessage: 'Ready' };
    }),
    stopAction: vi.fn(async () => {
      calls.push(['stop']);
    }),
    customAction: vi.fn(async ({ id, payload }: { id: string; payload: Values }) => {
      calls.push([id, payload]);
    }),
  };
  const play = vi.fn();
  const start = (load = async () => {}) => binding.start(target, load, play);
  // The host must never await the animation it is responsible for drawing.
  const send = async (values: Values) => {
    expect(receive(values)).toBeUndefined();
    await setImmediate();
  };
  return {
    target,
    calls,
    receive,
    start,
    send,
    play,
    report,
    unsubscribe,
    dispose: binding.dispose,
  };
}

describe('HTML Nodos playback', () => {
  it('captures pre-load data and pin changes, stages a hidden step, and never repeats a held level', async () => {
    const h = harness(single);
    const input = { Title: 'Before', Show: false, Step: 1 };
    h.receive(input);
    input.Title = 'Mutated by the host';
    expect(await h.start()).toBe(true);
    expect(h.calls).toEqual([['data', { Title: 'Before' }]]);
    await h.send({ Show: true, Step: 1n });
    await h.send({ Show: true, Step: 1 });
    await h.send({ Step: 2 });
    await h.send({ Show: false });
    await h.send({ Show: false, Step: 0 });
    await h.send({ Show: true, Title: 'After' });
    expect(h.calls.slice(1)).toEqual([
      ['play', 1],
      ['play', 2],
      ['stop'],
      ['data', { Title: 'After' }],
      ['play', 0],
    ]);
    expect(h.play).not.toHaveBeenCalled();
  });
  it('applies first values during loading before automatic entry and lets an explicit Show override startup', async () => {
    const h = harness({ ...single, startOnAir: true });
    await h.start(async () => {
      h.receive({ Title: 'First' });
      h.receive({ Step: 2 });
    });
    expect(h.calls).toEqual([
      ['data', { Title: 'First' }],
      ['play', 2],
    ]);
    const off = harness({ ...single, startOnAir: true });
    await off.start(async () => {
      off.receive({ Show: false });
    });
    expect(off.calls).toEqual([]);
  });
  it('gates even a fully painted Start/End and keeps the OUT visible until stop resolves', async () => {
    const h = harness(independent);
    const visibility = h.target.setOnAir;
    await h.start();
    expect(visibility).toHaveBeenLastCalledWith(false);
    await h.send({ Show: true });
    expect(visibility).toHaveBeenLastCalledWith(true);
    expect(visibility.mock.invocationCallOrder[1]).toBeLessThan(
      h.target.playAction.mock.invocationCallOrder[0]!,
    );
    await h.send({ Template: 1 });
    expect(visibility.mock.calls.map(([v]) => v)).toEqual([false, true, false, false, true]);
    expect(visibility.mock.invocationCallOrder[2]).toBeGreaterThan(
      h.target.stopAction.mock.invocationCallOrder[0]!,
    );
    expect(visibility.mock.invocationCallOrder[3]).toBeGreaterThan(
      h.target.selectTemplate.mock.invocationCallOrder[0]!,
    );
    await h.send({ Show: false });
    expect(visibility).toHaveBeenLastCalledWith(false);
  });
  it('hides a failed take but keeps an existing graphic visible if a step change fails', async () => {
    const h = harness(single);
    await h.start();
    h.target.playAction.mockRejectedValueOnce(new Error('Load failed'));
    await h.send({ Show: true });
    expect(h.target.setOnAir.mock.calls).toEqual([[false], [true], [false]]);
    await h.send({ Show: true });
    h.target.playAction.mockRejectedValueOnce(new Error('Step failed'));
    await h.send({ Step: 1 });
    expect(h.target.setOnAir).toHaveBeenLastCalledWith(true);
    expect(h.report).toHaveBeenCalledTimes(2);
  });
  it('fires custom actions once per rising edge, after entry, with no stale off-air trigger', async () => {
    const h = harness({ ...single, actions: [submit] });
    await h.start();
    await h.send({ Trigger: true });
    await h.send({ Trigger: true, Show: true });
    await h.send({ Trigger: false });
    await h.send({ Trigger: true, Title: 'Now' });
    await h.send({ Trigger: true });
    await h.send({ Trigger: false });
    await h.send({ Trigger: true });
    expect(h.calls).toEqual([
      ['play', 0],
      ['data', { Title: 'Now' }],
      ['flash', {}],
      ['flash', {}],
    ]);
  });
  it('reports invalid levels and failed actions, then accepts a retry', async () => {
    const h = harness(independent);
    await h.start();
    await h.send({ Show: 1, Step: 4, Template: -1 });
    expect(h.report).toHaveBeenCalledTimes(3);
    expect(h.calls).toEqual([]);
    h.target.playAction.mockResolvedValueOnce({
      statusCode: 409,
      statusMessage: 'Not ready',
    });
    await h.send({ Show: true });
    expect(h.report).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Not ready') }),
    );
    await h.send({ Show: true });
    expect(h.calls).toEqual([['play', 0]]);
  });
  it('switches plain templates OUT then IN and uses the selected input projection on every mount', async () => {
    const h = harness({ ...independent, actions: [{ ...submit, templateIndex: 1 }] });
    await h.start();
    await h.send({ Title: 'A', DataA: 2, DataB: 8, Show: true, Step: 2, Trigger: true });
    await h.send({ Template: 1n, Title: 'B', Trigger: false });
    await h.send({ Step: 1, Trigger: true });
    await h.send({ Template: 0 });
    expect(h.calls).toEqual([
      ['data', { Title: 'A', DataA: 2 }],
      ['play', 2],
      ['stop'],
      ['select', 1],
      ['data', { Title: 'B', DataB: 8 }],
      ['play', 0],
      ['play', 1],
      ['flash', {}],
      ['stop'],
      ['select', 0],
      ['data', { Title: 'B', DataA: 2 }],
      ['play', 0],
    ]);
  });
  it('stages a different member while hidden and validates Step against that member', async () => {
    const h = harness(independent);
    h.receive({ Template: 1, Step: 1 });
    await h.start();
    await h.send({ Step: 2 });
    expect(h.report).toHaveBeenCalledOnce();
    await h.send({ Show: true });
    expect(h.calls).toEqual([
      ['select', 1],
      ['play', 1],
    ]);
  });
  it('coalesces changes during the old OUT and does not replay a stale selection or pulse', async () => {
    const h = harness({
      ...independent,
      startOnAir: true,
      actions: [{ ...submit, templateIndex: 1 }],
    });
    await h.start();
    let finish!: () => void;
    h.target.stopAction.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await h.send({ Template: 1, Trigger: true, Step: 1 });
    await h.send({ Template: 2, Title: 'Newest' });
    expect(h.calls).toEqual([['play', 0]]);
    finish();
    await setImmediate();
    expect(h.calls).toEqual([
      ['play', 0],
      ['select', 2],
      ['data', { Title: 'Newest' }],
      ['play', 0],
    ]);
  });
  it('coordinated pins take just the named lane, update only its data, and queue zero as its own Out', async () => {
    const h = harness({
      ...coordinated,
      startOnAir: true,
      actions: [{ ...submit, slotId: 'programme' }],
    });
    const slotId = 'programme';
    h.receive({ Programme: 2n, slots: { programme: { stateId: 'wide', data: { Title: 'A' } } } });
    await h.start();
    await h.send({
      Programme: 2,
      slots: { programme: { stateId: 'wide', data: { Title: 'B' } } },
      Trigger: true,
    });
    await h.send({ Ticker: 1 });
    await h.send({ Programme: 0 });
    await h.send({ Programme: 0, Ticker: 1 });
    expect(h.calls).toEqual([
      ['transition.take', { slotId, stateId: 'wide', data: { Title: 'A' } }],
      ['transition.patch', { slotId, stateId: 'wide', data: { Title: 'B' } }],
      ['template.action', { slotId, actionId: 'flash' }],
      ['transition.take', { slotId: 'ticker', stateId: 'news' }],
      ['transition.out', { slotId }],
    ]);
  });
  it('keeps lane selectors authoritative over incompatible or unrelated slots data', async () => {
    const h = harness(coordinated);
    await h.start();
    await h.send({
      slots: { programme: { stateId: 'wide', data: { Title: 'Stale' } } },
      Programme: 1,
    });
    await h.send({ Programme: 3 });
    expect(h.calls).toEqual([['transition.take', { slotId: 'programme', stateId: 'equal' }]]);
    expect(h.report).toHaveBeenCalledTimes(1);
  });
  it('releases a blocking lane before a simultaneous Take regardless of pin order', async () => {
    const h = harness(coordinated);
    await h.start();
    await h.send({ Ticker: 1 });
    await h.send({ Programme: 2, Ticker: 0 });
    expect(h.calls).toEqual([
      ['transition.take', { slotId: 'ticker', stateId: 'news' }],
      ['transition.out', { slotId: 'ticker' }],
      ['transition.take', { slotId: 'programme', stateId: 'wide' }],
    ]);
  });
  it('isolates a denied Take and never retries it on a different lane change', async () => {
    const h = harness({ ...coordinated, actions: [{ ...submit, slotId: 'programme' }] });
    await h.start();
    h.target.customAction.mockRejectedValueOnce(new Error('Blocked lane'));
    await h.send({ Programme: 2, Ticker: 1, Trigger: true });
    await h.send({ Ticker: 0 });
    expect(h.report).toHaveBeenCalledTimes(1);
    expect(h.calls).toEqual([
      ['transition.take', { slotId: 'ticker', stateId: 'news' }],
      ['transition.out', { slotId: 'ticker' }],
    ]);
    await h.send({ Programme: 2 });
    expect(h.calls.at(-1)).toEqual(['transition.take', { slotId: 'programme', stateId: 'wide' }]);
  });
  it('plays authored defaults only when no lane pin overrides startup, applying matching data first', async () => {
    const data = { Title: 'Opening' };
    const h = harness(
      { ...coordinated, startOnAir: true },
      { slots: { programme: { stateId: 'wide' } } },
    );
    h.receive({ slots: { programme: { stateId: 'wide', data }, ticker: { stateId: 'news' } } });
    await h.start();
    expect(h.calls).toEqual([
      ['data', { slots: { programme: { data } } }],
      ['play', 0],
    ]);
    for (const value of [0, -1]) {
      const idle = harness({ ...coordinated, startOnAir: true });
      idle.receive({ Programme: value });
      await idle.start();
      expect(idle.calls).toEqual([]);
    }
  });
  it('never runs a lane action after its lane was taken out', async () => {
    const h = harness({ ...coordinated, actions: [{ ...submit, slotId: 'programme' }] });
    await h.start();
    await h.send({ Programme: 1 });
    await h.send({ Programme: 0, Trigger: true });
    expect(h.calls).toEqual([
      ['transition.take', { slotId: 'programme', stateId: 'equal' }],
      ['transition.out', { slotId: 'programme' }],
    ]);
  });
  it('retains the normal coordinated Show lifecycle when lane selectors are disabled', async () => {
    const h = harness({ mode: 'coordinated', show: 'Show' });
    await h.start();
    const slots = { programme: { stateId: 'wide', data: { Title: 'B' } } };
    await h.send({ Show: true, slots });
    await h.send({ Show: false });
    expect(h.target.setOnAir).not.toHaveBeenCalled();
    expect(h.calls).toEqual([['data', { slots }], ['play', 0], ['stop']]);
  });
  it('projects snapshots with the active member schema after a hidden selection', async () => {
    const second = { ...member(['Title']), exposure: { Title: { properties: { secret: false } } } };
    const h = harness({ ...independent, members: [member([]), second] });
    const Title = { name: 'Guest', secret: 'omit' };
    await h.start();
    await h.send({ Title });
    Title.name = 'Changed later';
    await h.send({ Template: 1, Show: true });
    expect(h.calls).toEqual([
      ['select', 1],
      ['data', { Title: { name: 'Guest' } }],
      ['play', 0],
    ]);
  });
  it('does not enter an independent template if the binding is disposed mid-selection', async () => {
    const h = harness(independent);
    await h.start();
    h.target.selectTemplate.mockImplementationOnce(async () => h.dispose());
    await h.send({ Template: 2, Show: true, Title: 'Loading' });
    expect(h.target.playAction).not.toHaveBeenCalled();
    expect(h.target.updateAction).not.toHaveBeenCalled();
  });
  it('suppresses work after disposal, even with load still in progress', async () => {
    const h = harness({ ...single, startOnAir: true });
    expect(
      await h.start(async () => {
        h.receive({ Title: 'Late' });
        h.dispose();
      }),
    ).toBe(false);
    expect(h.unsubscribe).toHaveBeenCalledOnce();
    await h.send({ Show: true });
    expect(h.calls).toEqual([]);
  });
});
