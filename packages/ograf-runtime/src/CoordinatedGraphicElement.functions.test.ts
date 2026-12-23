import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CompiledTransitionLogicDescriptor, LoadParams } from '@ograf-editor/ograf-types';
import type { LogicFunctionResult } from '@ograf-editor/scene-model';
import * as sandbox from './logicFunctionSandbox';
import { tickFramePlayers } from './framePlayer';

// Exercise the real coordinator, composition and Function queue with an empty DOM and fake workers.
vi.hoisted(() => {
  class Host extends EventTarget {
    style = {};
    dataset = {};
    ownerDocument = Object.assign(new EventTarget(), {
      defaultView: null,
      createElement: () => new Host(),
      fonts: { ready: Promise.resolve() },
    });
    attachShadow() {
      return new Host();
    }
    append() {}
    remove() {}
    replaceChildren() {}
    querySelectorAll() {
      return [];
    }
  }
  vi.stubGlobal('HTMLElement', Host);
});

import { CoordinatedGraphicElement } from './CoordinatedGraphicElement';

const size = { width: 1920, height: 1080 };
const states = [
  { id: 'drive', slotId: 'main' },
  { id: 'tracking', slotId: 'main' },
  { id: 'impact', slotId: 'side' },
];
class Replay extends CoordinatedGraphicElement {
  // Exported packages filter operator input through the compiled exposure policy.
  protected resolveExternalTemplateData(
    templateId: string,
    data: Record<string, unknown>,
    current: Record<string, unknown>,
  ) {
    return this.filterPublicTemplateData(templateId, data, current);
  }

  static transitionDescriptor: CompiledTransitionLogicDescriptor = {
    version: 1,
    id: 'sports',
    name: 'Sports',
    ...size,
    frameRate: 50,
    definition: {
      version: 6,
      id: 'logic',
      name: 'Replay',
      defaultTransitionId: 'fade',
      slots: [
        { id: 'main', name: 'Main', order: 0, updateMode: 'in-place' },
        { id: 'side', name: 'Side', order: 1 },
      ],
      states: states.map(({ id, slotId }) => ({ id, name: id, slotId, templateId: id })),
      transitions: [
        {
          id: 'fade',
          name: 'Fade',
          durationFrames: 10,
          outgoingFrames: 10,
          incomingStartFrame: 0,
          incomingFrames: 10,
          sharedFrames: 10,
          easing: 'linear',
        },
      ],
      routes: [],
      sharedInstances: [],
      initialSharedValues: [],
    },
    templates: states.map(({ id }) => ({
      id,
      name: id,
      dataDefaults: { preset: id, score: 0 },
      sharedLayers: [],
      sharedDataBindings: [],
      descriptor: {
        ...size,
        frameRate: 50,
        backgroundColor: 'transparent',
        dataExposure: { score: { exposed: false } },
        layers: [],
        keyframes: [],
        transitions: [],
        stepKeyframeIds: [],
        stepCount: 0,
        startKeyframeId: 'off',
        endKeyframeId: 'off',
        customActions: [{ id: 'pause', name: 'Pause', durationFrames: 0 }],
        functions: [
          {
            id: 'replay',
            name: id,
            type: 'javascript',
            version: 1,
            source: '() => ({})',
            enabled: true,
            inputs: { selected: 'preset' },
            outputs: { value: 'score' },
            actions: ['pause'],
          },
        ],
      },
    })),
    sharedInstances: [],
  };
}

function worker() {
  return {
    ready: Promise.resolve(),
    invoke: vi.fn<sandbox.LogicFunctionSandbox['invoke']>(async ({ event }) =>
      event.type === 'play' ? { data: { value: 1 } } : {},
    ),
    dispose: vi.fn(),
  };
}

let graphic: Replay;
const load = (renderType: LoadParams['renderType'] = 'realtime', stateId: string | null = null) =>
  graphic.load({
    renderType,
    renderCharacteristics: { resolution: size, frameRate: 50 },
    data: { slots: { main: { stateId }, side: { stateId: null } } },
  });
const command = (id: string, payload: Record<string, unknown>) =>
  graphic.customAction({ id, payload, skipAnimation: true });
const current = (slotId = 'main') => graphic.getPlayoutSnapshot().slots[slotId]!.current;
const take = async (stateId: string, slotId = 'main') => {
  expect(await command('transition.take', { slotId, stateId })).toEqual({ statusCode: 200 });
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(sandbox, 'createLogicFunctionSandbox').mockImplementation(worker);
  graphic = new Replay();
});
afterEach(async () => {
  await graphic.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('rejects non-realtime playback before starting any Function', async () => {
  expect(await load('non-realtime')).toMatchObject({
    statusCode: 550,
    statusMessage: expect.stringMatching(/real-?time/i),
  });
  expect(sandbox.createLogicFunctionSandbox).not.toHaveBeenCalled();
});

it('starts the loaded selection once on Play and changes its preset without resetting the clock', async () => {
  const active = worker();
  vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(active);
  expect(await load('realtime', 'drive')).toEqual({ statusCode: 200 });
  expect(current()).toBeNull();
  expect((await graphic.playAction({ goto: 0, skipAnimation: true })).statusCode).toBe(200);
  await vi.advanceTimersByTimeAsync(100);
  expect(current()?.data).toEqual({ preset: 'drive', score: 1 });
  await take('drive');
  expect(
    await graphic.updateAction({
      data: { slots: { main: { data: { preset: 'second' } } } },
      skipAnimation: true,
    }),
  ).toEqual({ statusCode: 200 });
  await vi.advanceTimersByTimeAsync(0);
  expect(active.invoke.mock.calls.map(([ctx]) => ctx.event.type)).toEqual(['load', 'play', 'data']);
  expect(active.invoke.mock.calls.at(-1)?.[0].data).toEqual({ selected: 'second' });
  expect(active.invoke.mock.calls.at(-1)?.[0].nowMs).toBeGreaterThanOrEqual(100);
  expect(current()?.data).toEqual({ preset: 'second', score: 1 });
  expect(sandbox.createLogicFunctionSandbox).toHaveBeenCalledOnce();
  await graphic.dispose();
  expect(active.dispose).toHaveBeenCalledOnce();
});

it('keeps matching Function and action IDs isolated across lanes', async () => {
  expect(await load()).toEqual({ statusCode: 200 });
  const main = worker();
  const side = worker();
  vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(main).mockReturnValueOnce(side);
  await take('drive');
  await take('impact', 'side');
  expect(current()?.data.score).toBe(1);
  expect(current('side')?.data.score).toBe(1);
  main.invoke.mockImplementation(async ({ event }) => ({
    data: { value: event.type === 'custom-action' ? 3 : 2 },
  }));
  expect(await command('transition.patch', { slotId: 'main', data: { preset: 'new' } })).toEqual({
    statusCode: 200,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(current()?.data.score).toBe(2);
  expect(main.invoke.mock.calls.at(-1)?.[0]).toMatchObject({
    event: { type: 'data', changed: { selected: 'new' } },
    data: { selected: 'new' },
  });
  expect(await command('template.action', { slotId: 'main', actionId: 'pause' })).toEqual({
    statusCode: 200,
  });
  expect(main.invoke.mock.calls.at(-1)?.[0].event).toMatchObject({
    type: 'custom-action',
    actionId: 'pause',
  });
  expect(current()?.data.score).toBe(3);
  expect(side.invoke.mock.calls.map(([ctx]) => ctx.event.type)).toEqual(['load', 'play']);
  expect(current('side')?.data).toEqual({ preset: 'impact', score: 1 });
});

it('passes only exposed action data to the worker and its input bindings', async () => {
  await load();
  const active = worker();
  vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(active);
  await take('drive');
  expect(
    await command('template.action', {
      slotId: 'main',
      actionId: 'pause',
      data: { preset: 'changed', score: 99 },
    }),
  ).toEqual({ statusCode: 200 });
  const action = active.invoke.mock.calls.find(([ctx]) => ctx.event.type === 'custom-action');
  expect(action?.[0].event.payload).toEqual({ preset: 'changed' });
  expect(action?.[0].data).toEqual({ selected: 'changed' });
  expect(current()?.data).toEqual({ preset: 'changed', score: 1 });
});

it.each(['transition.out', 'transition.clear'])(
  'retains the operator preset but drops stale Function output on a fresh Take after %s',
  async (operation) => {
    await load();
    await take('drive');
    expect(
      await command('transition.patch', { slotId: 'main', data: { preset: 'second' } }),
    ).toEqual({
      statusCode: 200,
    });
    expect(current()?.data).toEqual({ preset: 'second', score: 1 });
    expect(await command(operation, { slotId: 'main' })).toEqual({ statusCode: 200 });
    const fresh = worker();
    fresh.invoke.mockResolvedValue({});
    vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(fresh);
    await take('drive');
    expect(current()?.data).toEqual({ preset: 'second', score: 0 });
  },
);

it('keeps a prepared replay off air and releases it if cancelled', async () => {
  await load();
  const prepared = worker();
  vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(prepared);
  expect(await graphic.prepareSlot({ slotId: 'main', stateId: 'drive' })).toEqual({
    statusCode: 200,
  });
  expect(current()).toBeNull();
  expect(prepared.invoke.mock.calls.map(([ctx]) => ctx.event.type)).toEqual(['load']);
  await graphic.cancelPreparedSlot('main');
  expect(prepared.dispose).toHaveBeenCalledOnce();
});

it('publishes a prepared Function’s load output only when that replay goes on air', async () => {
  await load();
  await take('drive');
  const prepared = worker();
  prepared.invoke.mockImplementation(async ({ event }) =>
    event.type === 'load' ? { data: { value: 7 } } : {},
  );
  vi.mocked(sandbox.createLogicFunctionSandbox).mockReturnValueOnce(prepared);
  expect(await graphic.prepareSlot({ slotId: 'main', stateId: 'tracking' })).toEqual({
    statusCode: 200,
  });
  expect(current()?.data).toEqual({ preset: 'drive', score: 1 });
  expect(await graphic.takePreparedSlot({ slotId: 'main', skipAnimation: true })).toEqual({
    statusCode: 200,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(current()?.data).toEqual({ preset: 'tracking', score: 7 });
  expect(prepared.invoke.mock.calls.map(([ctx]) => ctx.event.type)).toEqual(['load', 'play']);
});

it('leaves the live replay intact if the next sandbox fails to start', async () => {
  await load();
  await take('drive');
  const previous = current();
  const failed = worker();
  vi.mocked(sandbox.createLogicFunctionSandbox).mockImplementationOnce(() => ({
    ...failed,
    ready: Promise.reject(new Error('Cannot initialize replay')),
  }));
  expect(await command('transition.take', { slotId: 'main', stateId: 'tracking' })).toMatchObject({
    statusCode: 550,
    statusMessage: expect.stringContaining('Cannot initialize replay'),
  });
  expect(failed.dispose).toHaveBeenCalledOnce();
  expect(current()).toEqual(previous);
});

it('ignores a late tick after replacement and releases workers on Out and Clear', async () => {
  await load();
  const first = worker();
  const next = worker();
  const repeat = worker();
  let complete!: (result: LogicFunctionResult) => void;
  const pending = new Promise<LogicFunctionResult>((resolve) => {
    complete = resolve;
  });
  first.invoke.mockImplementation(async ({ event, nowMs }) => {
    if (event.type === 'tick') return pending;
    return event.type === 'play' ? { wakeAt: nowMs + 20 } : {};
  });
  vi.mocked(sandbox.createLogicFunctionSandbox)
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(next)
    .mockReturnValueOnce(repeat);
  await take('drive');
  await vi.advanceTimersByTimeAsync(25);
  expect(first.invoke.mock.calls.at(-1)?.[0].event.type).toBe('tick');
  const switchReplay = graphic.customAction({
    id: 'transition.take',
    payload: { slotId: 'main', stateId: 'tracking' },
  });
  await vi.advanceTimersByTimeAsync(0);
  complete({ data: { value: 99 }, wakeAt: 1 });
  await vi.advanceTimersByTimeAsync(40);
  tickFramePlayers();
  const lane = graphic.getPlayoutSnapshot().slots.main!;
  expect(lane.outgoing?.data).toEqual({ preset: 'drive', score: 0 });
  expect(lane.incoming?.data).toEqual({ preset: 'tracking', score: 1 });
  await vi.advanceTimersByTimeAsync(200);
  tickFramePlayers();
  expect(await switchReplay).toEqual({ statusCode: 200 });
  expect(first.dispose).toHaveBeenCalledOnce();
  expect(current()?.data).toEqual({ preset: 'tracking', score: 1 });
  expect(await command('transition.out', { slotId: 'main' })).toEqual({ statusCode: 200 });
  expect(next.dispose).toHaveBeenCalledOnce();
  await take('drive');
  expect(current()?.data).toEqual({ preset: 'drive', score: 1 });
  expect(await command('transition.clear', {})).toEqual({ statusCode: 200 });
  expect(repeat.dispose).toHaveBeenCalledOnce();
  expect(current()).toBeNull();
});
