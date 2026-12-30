import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const runtime = readFileSync(new URL('./offlinePreviewRuntime.js', import.meta.url), 'utf8');
const source = runtime
  .slice(runtime.indexOf('  async function templateModule('), runtime.lastIndexOf('})();'))
  .replace('await import(moduleUrl)', 'await importMember(moduleUrl)');

async function setup(host = false, mode = 'independent') {
  const events: string[] = [];
  const templates = ['Alpha', 'Beta'].map((name, index) => ({
    name,
    mainJs: name + '.js',
    resources: [{ path: 'image.png', data: name }],
    manifest: {
      name,
      supportsRealTime: true,
      schema: { default: { text: name } },
      renderRequirements: [{ resolution: { width: { exact: 640 + index } } }],
    },
  }));
  let change: () => Promise<void>;
  const selector = {
    value: '',
    disabled: false,
    setAttribute() {},
    appendChild() {},
    addEventListener(_: string, callback: typeof change) {
      change = callback;
    },
  };
  class Element {
    style = {};
    text = '';
    load({ data }: { data: { text: string } }) {
      this.text = data.text;
      events.push('load ' + this.text);
      if (fail && data.text === 'Beta') throw new Error('Missing font');
    }
    dispose() {
      events.push('dispose ' + this.text);
    }
    remove() {}
    playAction() {
      events.push('play ' + this.text);
      return { currentStep: 0 };
    }
  }
  let fail = false;
  const classes = new Map<string, typeof Element>();
  const context = {
    templates,
    members: templates,
    manifest: templates[0]!.manifest,
    payload: { nodos: { playback: mode === 'legacy' ? undefined : { mode } } },
    nodosHost: host,
    disposed: false,
    coordinatedSet: false,
    view: { setDimensions: vi.fn(), showControls: vi.fn() },
    modules: new Map(),
    document: {
      createElement: (tag: string) => {
        const Constructor = classes.get(tag);
        if (Constructor) return new Constructor();
        return tag === 'select' ? selector : {};
      },
      querySelector: () => ({ replaceChildren() {} }),
    },
    stage: { style: { visibility: '' }, appendChild() {} },
    HTMLElement: Element,
    customElements: { define: (key: string, value: typeof Element) => classes.set(key, value) },
    importMember: vi.fn(async () => ({ default: class extends Element {} })),
    graphic: undefined as Element | undefined,
    scheduler: undefined,
    releaseFrameCueLog: undefined,
    currentStep: undefined as number | undefined,
    templateIndex: undefined as number | undefined,
    transport: {},
    dataPanel: { replaceChildren: vi.fn() },
    actionsPanel: { replaceChildren: vi.fn() },
    say: vi.fn(),
    showData: vi.fn(),
    showActions: vi.fn(),
    setupTransport: vi.fn(),
    installFrameCueLog: (el: Element) => () => events.push('unlink ' + el.text),
    abortOfflineImageReads: vi.fn(),
    refreshFpsVisibility: vi.fn(),
    refreshStepStatus: vi.fn(),
    call(action: string) {
      events.push(action + ' ' + context.graphic?.text);
      return { currentStep: 0 };
    },
    defaults: (schema: { default: object }) => structuredClone(schema.default),
    constraint: (input: { exact: number } | undefined, fallback: number) =>
      input?.exact ?? fallback,
    check: (result: unknown) => result,
    clone: structuredClone,
    mime: () => 'image/png',
    blob: (data: string) => 'blob:' + data,
    createNodosInputBinding: () =>
      host
        ? {
            async start(
              target: {
                selectTemplate: (index: number) => Promise<void>;
                playAction: () => void;
                setOnAir?: (visible: boolean) => void;
              },
              load: () => Promise<void>,
            ) {
              const controlled = mode === 'single' || mode === 'independent';
              expect(context.stage.style.visibility).toBe(controlled ? 'hidden' : '');
              await load();
              await target.selectTemplate(1);
              if (controlled) {
                expect(context.stage.style.visibility).toBe('hidden');
                target.setOnAir!(true);
                expect(context.stage.style.visibility).toBe('');
              } else expect(target.setOnAir).toBeUndefined();
              target.playAction();
              target.setOnAir?.(false);
              return true;
            },
          }
        : null,
  };
  await runInNewContext(`(async function(){${source}})()`, context);
  expect(context.say.mock.calls).toEqual([['Ready.']]);
  if (!host) events.length = 0;
  return {
    context,
    events,
    selector,
    async select(index: number, failLoad = false) {
      fail = failLoad;
      selector.value = String(index);
      await change();
    },
  };
}

describe('standalone independent template playback', () => {
  it('loads off air, scopes edits to each template and reuses registered modules', async () => {
    const { context, events, select } = await setup();
    expect(context.stage.style.visibility).toBe('');
    context.showData.mock.calls[0]![1].text = 'Edited';
    await select(1);
    expect(events).toEqual(['load Beta', 'unlink Alpha', 'dispose Alpha']);
    expect(context.view.setDimensions).toHaveBeenLastCalledWith(641, 1080);
    expect(context.actionsPanel.replaceChildren).toHaveBeenCalledTimes(2);
    await select(0);
    expect(context.graphic?.text).toBe('Edited');
    expect(context.importMember).toHaveBeenCalledTimes(2);
  });

  it('stops the active template before loading and playing the next at its first step', async () => {
    const { context, events, select } = await setup();
    context.currentStep = 1;
    await select(1);
    expect(events).toEqual([
      'stopAction Alpha',
      'load Beta',
      'unlink Alpha',
      'dispose Alpha',
      'playAction Beta',
    ]);
    expect(context.currentStep).toBe(0);
  });

  it('releases a failed candidate and keeps the previous selection usable', async () => {
    const { context, selector, select, events } = await setup();
    await select(1, true);
    expect(context.say).toHaveBeenLastCalledWith('Missing font', true);
    expect(events).toEqual(['load Beta', 'unlink Beta', 'dispose Beta']);
    expect(selector).toMatchObject({ value: '0', disabled: false });
    await select(1);
    expect(context.graphic?.text).toBe('Beta');
  });

  it('routes host commands to the selected member without adding a browser selector', async () => {
    const { context, selector, events } = await setup(true);
    expect(events).toEqual([
      'load Alpha',
      'load Beta',
      'unlink Alpha',
      'dispose Alpha',
      'play Beta',
    ]);
    expect(context.stage.style.visibility).toBe('hidden');
    expect(context.templateIndex).toBe(1);
    expect(context.graphic?.text).toBe('Beta');
    expect(context.view.showControls).toHaveBeenCalledWith(false);
    expect(selector.value).toBe('');
  });

  it.each(['legacy', 'coordinated'])('leaves %s host stage visibility alone', async (mode) => {
    const { context } = await setup(true, mode);
    expect(context.stage.style.visibility).toBe('');
  });
});
