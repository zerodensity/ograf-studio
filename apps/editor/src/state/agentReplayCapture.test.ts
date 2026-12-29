import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CompiledGraphicDescriptor } from '@ograf-editor/ograf-types';
import { captureReplay } from './agentReplayCapture';

const runtime = vi.hoisted(() => ({
  load: vi.fn(),
  play: vi.fn(),
  dispose: vi.fn(),
}));
vi.mock('@ograf-editor/ograf-runtime', () => ({
  GraphicElement: class extends EventTarget {
    shadowRoot = {};
    load = runtime.load;
    playAction = runtime.play;
    dispose = runtime.dispose;
  },
}));

const descriptor = {
  width: 1920,
  height: 1080,
  frameRate: 50,
  stepCount: 1,
  mediaCues: [{ muted: false }],
} as CompiledGraphicDescriptor;
const root = () =>
  ({ setAttribute: vi.fn(), append: vi.fn(), remove: vi.fn() }) as unknown as HTMLElement;
let graphic: EventTarget & { descriptor: CompiledGraphicDescriptor; shadowRoot: ShadowRoot };

beforeEach(() => {
  vi.useFakeTimers();
  runtime.load.mockResolvedValue({ statusCode: 200 });
  runtime.play.mockResolvedValue({ statusCode: 200 });
  runtime.dispose.mockResolvedValue(undefined);
  const tags = new Map<string, new () => typeof graphic>();
  vi.stubGlobal('customElements', { get: tags.get.bind(tags), define: tags.set.bind(tags) });
  vi.stubGlobal('document', {
    createElement: (tag: string) => (graphic = new (tags.get(tag)!)()),
    body: { append: vi.fn() },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('captures from Take In even before a long entrance ends and mutes only its own copy', async () => {
  const mount = root();
  const render = vi.fn().mockResolvedValue('picture');
  runtime.play.mockReturnValue(new Promise(() => {}));
  const result = captureReplay(descriptor, { demoPreset: 'Q4' }, 2000, mount, render);
  await vi.advanceTimersByTimeAsync(1999);
  expect(runtime.load).toHaveBeenCalledWith(
    expect.objectContaining({
      renderType: 'realtime',
      data: { demoPreset: 'Q4' },
    }),
  );
  expect(runtime.play).toHaveBeenCalledWith({ goto: 0 });
  expect(graphic.descriptor.mediaCues?.[0]?.muted).toBe(true);
  expect(descriptor.mediaCues?.[0]?.muted).toBe(false);
  expect(render).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBe('picture');
  expect(render).toHaveBeenCalledWith(expect.any(AbortSignal), graphic.shadowRoot);
  expect(mount.remove).toHaveBeenCalledOnce();
  expect(runtime.dispose).toHaveBeenCalledOnce();
});

it('disposes disconnected or failed replays instead of returning a static fallback', async () => {
  const stop = new AbortController();
  const mount = root();
  const render = vi.fn();
  const result = captureReplay(descriptor, {}, 2000, mount, render, stop.signal);
  await vi.advanceTimersByTimeAsync(10);
  stop.abort(new Error('connection closed'));
  await expect(result).rejects.toThrow('connection closed');
  expect(mount.remove).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  runtime.play.mockResolvedValue({ statusCode: 500, statusMessage: 'play failed' });
  await expect(captureReplay(descriptor, {}, 2000, root(), render)).rejects.toThrow('play failed');
  expect(runtime.dispose).toHaveBeenCalledTimes(2);
  expect(render).not.toHaveBeenCalled();
});
