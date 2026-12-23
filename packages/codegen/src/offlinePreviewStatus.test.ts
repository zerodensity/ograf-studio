import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const runtime = readFileSync(new URL('./offlinePreviewRuntime.js', import.meta.url), 'utf8');
const classification = runtime.slice(
  runtime.indexOf('  const coordinatedSet ='),
  runtime.indexOf("  const stage = document.getElementById('stage');"),
);
const controls = runtime.slice(
  runtime.indexOf('  function setupTransport()'),
  runtime.indexOf('  function call('),
);
type Control = { id: string; textContent: string; disabled: boolean; click: () => void };

function statusHarness(manifest: object, scheduler?: object) {
  const buttons: Control[] = [];
  const keyHandlers: Array<(event: object) => void> = [];
  const append = (...items: Control[]) => buttons.push(...items);
  const key = (key: string, editing = false) => {
    const preventDefault = vi.fn();
    for (const handler of keyHandlers)
      handler({ key, preventDefault, target: { closest: () => editing } });
    return preventDefault;
  };
  const context = {
    manifest,
    scheduler,
    currentStep: undefined as number | undefined,
    stepStatus: { textContent: '' },
    transport: { append, appendChild: append },
    button: (textContent: string, callback: () => void) => ({
      textContent,
      disabled: false,
      click(this: Control) {
        if (!this.disabled) callback();
      },
    }),
    document: {
      getElementById: (id: string) => buttons.find((button) => button.id === id),
      addEventListener: (type: string, handler: (event: object) => void) => {
        if (type === 'keydown') keyHandlers.push(handler);
      },
    },
    call: vi.fn().mockResolvedValue({ statusCode: 200, currentStep: 0 }),
    say: vi.fn(),
    check: (value: unknown) => value,
  };
  const api = runInNewContext(
    `${classification}\n${controls}\nsetupTransport();\n({ run, refreshStepStatus })`,
    context,
  ) as {
    run: (label: string, callback: () => unknown, lifecycle?: string) => void;
    refreshStepStatus: () => void;
  };
  return { ...api, context, buttons, key };
}

describe('offline preview header status', () => {
  it.each([false, true])(
    'offers only Clear All on coordinated sets (rendered: %s)',
    async (rendered) => {
      const { context, run, buttons, key } = statusHarness(
        {
          schema: { properties: { slots: { properties: { headline: {}, chart: {} } } } },
          customActions: [{ id: 'transition.take' }, { id: 'transition.clear' }],
        },
        rendered ? {} : undefined,
      );
      expect(context.stepStatus.textContent).toBe('Coordinated set');
      expect(buttons.map((b) => b.id)).toEqual(['out']);
      expect(buttons[0]!.textContent).toBe('Clear All');
      run('Take Headline', () => ({ statusCode: 200 }));
      await vi.waitFor(() => expect(context.say).toHaveBeenCalled());
      expect(key('ArrowRight')).not.toHaveBeenCalled();
      expect(key('ArrowLeft')).not.toHaveBeenCalled();
      buttons[0]!.click();
      await vi.waitFor(() =>
        expect(context.say).toHaveBeenLastCalledWith(
          rendered ? 'Clear All scheduled.' : 'Clear All complete.',
        ),
      );
      expect(context.call.mock.calls).toEqual([['stopAction', {}]]);
      expect(context.stepStatus.textContent).toBe('Coordinated set');
      expect(context.currentStep).toBeUndefined();
    },
  );

  it('retains single-template step buttons and keyboard navigation outside form fields', async () => {
    const { context, buttons, key } = statusHarness({ stepCount: 3 });
    expect(buttons.map((b) => b.id)).toEqual(['back', 'play', 'out']);
    expect(buttons.map((b) => b.textContent)).toEqual(['⏮ Back', 'Take In ▶', 'Take Out']);
    expect(buttons[0]!.disabled).toBe(true);
    expect(key('ArrowRight', true)).not.toHaveBeenCalled();
    expect(key('ArrowRight')).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(buttons[1]!.textContent).toBe('Next ⏭'));
    expect(key('ArrowLeft')).toHaveBeenCalledOnce();
    buttons[2]!.click();
    await vi.waitFor(() => expect(buttons[1]!.textContent).toBe('Take In ▶'));
    expect(context.call.mock.calls).toEqual([
      ['playAction', { delta: 1 }],
      ['playAction', { delta: -1 }],
      ['stopAction', {}],
    ]);
    expect(statusHarness({ stepCount: 3 }, {}).buttons[1]!.textContent).toBe('Play / Next ▶');
  });

  it('keeps ordinary real-time steps and rendered-preview labels', () => {
    for (const manifest of [
      { stepCount: 3 },
      { schema: { properties: { slots: { properties: {} } } } },
      { customActions: [{ id: 'transition.take' }] },
    ]) {
      const { context, refreshStepStatus } = statusHarness(manifest);
      expect(context.stepStatus.textContent).toBe('Off air');
      context.currentStep = 0;
      refreshStepStatus();
      expect(context.stepStatus.textContent).toBe(`Step 1 of ${'stepCount' in manifest ? 3 : 1}`);
      expect(statusHarness(manifest, {}).context.stepStatus.textContent).toBe('Rendered preview');
    }
  });
});
