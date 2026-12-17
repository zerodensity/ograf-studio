import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mountGraphic } = vi.hoisted(() => ({ mountGraphic: vi.fn() }));
vi.mock('./ograf-player.js', () => ({
  dataFromSchemaDefaults: () => ({}),
  mountOGrafGraphic: mountGraphic,
}));

class TestNode {
  id = '';
  textContent = '';
  hidden = true;
  className = '';
  disabled = false;
  checked = false;
  value = '';
  type = '';
  name = '';
  required = false;
  badInput = false;
  min: string | number = '';
  max: string | number = '';
  step: string | number = '';
  src = '';
  title = '';
  boundsWidth = 0;
  offsetWidth = 330;
  offsetHeight = 200;
  dataset: Record<string, string> = {};
  children: unknown[] = [];
  parent: TestNode | undefined;
  classList = { add: vi.fn(), remove: vi.fn() };
  focus = vi.fn();
  private properties = new Map<string, string>();
  private attributes = new Map<string, string>();
  style = {
    left: '',
    top: '',
    setProperty: (name: string, value: string) => this.properties.set(name, value),
    removeProperty: (name: string) => this.properties.delete(name),
    getPropertyValue: (name: string) => this.properties.get(name) ?? '',
  };
  private capturedPointer?: number;
  private listeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();
  private validationMessage = '';

  constructor(readonly tag = 'div') {}

  addEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, listener: (event: Record<string, unknown>) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: Record<string, unknown> = {}) {
    const emitted = { preventDefault: vi.fn(), target: this, ...event, currentTarget: this };
    for (const listener of this.listeners.get(type) ?? []) listener(emitted);
    if (type === 'input' || type === 'change') this.parent?.emit(type, emitted);
  }
  click() {
    this.emit('click');
  }
  append(...children: TestNode[]) {
    for (const child of children) {
      child.remove();
      child.parent = this;
    }
    this.children.push(...children);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = undefined;
  }
  checkValidity() {
    if (this.disabled) return true;
    if (this.validationMessage) return false;
    if (this.badInput) return false;
    if (!String(this.value).trim()) return !this.required;
    if (this.type !== 'number' && this.type !== 'range') return true;
    const value = Number(this.value);
    if (!Number.isFinite(value)) return false;
    const minimum = this.min === '' ? undefined : Number(this.min);
    const maximum = this.max === '' ? undefined : Number(this.max);
    if (minimum !== undefined && value < minimum) return false;
    if (maximum !== undefined && value > maximum) return false;
    if (this.step !== 'any') {
      const step = this.step === '' ? 1 : Number(this.step);
      if (Number.isFinite(step) && step > 0) {
        const multiple = (value - (minimum ?? 0)) / step;
        if (
          Math.abs(multiple - Math.round(multiple)) >
          Number.EPSILON * Math.max(1, Math.abs(multiple)) * 8
        )
          return false;
      }
    }
    return true;
  }
  setCustomValidity(message: string) {
    this.validationMessage = message;
  }
  get valueAsNumber() {
    return String(this.value).trim() ? Number(this.value) : NaN;
  }
  get validity() {
    return { badInput: this.badInput, valid: this.checkValidity() };
  }
  reportValidity() {
    return this.checkValidity();
  }
  add(option: TestNode) {
    if (!this.children.length) this.value = option.value;
    this.append(option);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  contains(target: unknown): boolean {
    return (
      this === target ||
      this.children.some((child) => child instanceof TestNode && child.contains(target))
    );
  }
  get firstElementChild(): TestNode | null {
    return this.children.find((child): child is TestNode => child instanceof TestNode) ?? null;
  }
  querySelectorAll(selectors: string): TestNode[] {
    const tags = selectors.split(',').map((tag) => tag.trim());
    return this.children.flatMap((child) =>
      child instanceof TestNode
        ? [...(tags.includes(child.tag) ? [child] : []), ...child.querySelectorAll(selectors)]
        : [],
    );
  }
  setPointerCapture(id: number) {
    this.capturedPointer = id;
  }
  hasPointerCapture(id: number) {
    return this.capturedPointer === id;
  }
  releasePointerCapture() {
    this.capturedPointer = undefined;
  }
  getBoundingClientRect() {
    return {
      left: parseFloat(this.style.left) || 0,
      top: parseFloat(this.style.top) || 0,
      width: this.boundsWidth,
    };
  }
  replaceChildren(...children: TestNode[]) {
    for (const child of this.children) if (child instanceof TestNode) child.parent = undefined;
    this.children = [];
    this.append(...children);
  }
}

class TestEventSource {
  static OPEN = 1;
  readyState = TestEventSource.OPEN;
  private listeners = new Map<string, (event: { data: string }) => void>();

  addEventListener(type: string, listener: (event: { data: string }) => void) {
    this.listeners.set(type, listener);
  }
  emit(type: string, value: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(value) });
  }
}

const seed = { revision: 1, command: { kind: 'play' } };
const update = { revision: 2, command: { kind: 'update', data: { headline: 'Latest headline' } } };

function snapshot(
  publicationId: string,
  commands: unknown[] = [seed],
  canControl = false,
  mode: { syncViewers?: boolean; syncVersion?: number; feeds?: unknown[] } = {},
) {
  return {
    publicationId,
    manifestUrl: `/package/${publicationId}.ograf.json`,
    canControl,
    revision: commands.length,
    commands,
    syncViewers: true,
    syncVersion: 0,
    ...mode,
  };
}

function testPlayer() {
  return {
    manifest: { name: 'Signal Blue' },
    play: vi.fn(),
    stop: vi.fn(async () => {}),
    update: vi.fn(),
    action: vi.fn(),
    dispose: vi.fn(async () => {}),
  };
}

function coordinatedPlayer() {
  const catalog = {
    version: 1,
    templates: [
      { id: 'lower', name: 'Lower third' },
      { id: 'breaking', name: 'Breaking news' },
      { id: 'bug', name: 'Corner logo' },
    ],
    slots: [
      { id: 'headline', name: 'Headlines', stateIds: ['standard', 'breaking'] },
      { id: 'corner', name: 'Corner logo', stateIds: ['logo'] },
    ],
    states: [
      {
        id: 'standard',
        name: 'Regular lower third with the full template name',
        slotId: 'headline',
        templateId: 'lower',
      },
      { id: 'breaking', name: 'Breaking news', slotId: 'headline', templateId: 'breaking' },
      { id: 'logo', name: 'Station logo', slotId: 'corner', templateId: 'bug' },
    ],
  };
  const slots: Record<string, { current?: { stateId: string }; incoming?: { stateId: string } }> =
    {};
  const copy = {
    ...testPlayer(),
    manifest: {
      name: 'Broadcast set',
      v_ografDiscovery: { version: 1, kind: 'package', catalog },
      v_ografDockThumbnails: {
        lower: 'assets/dock-thumbnails/template-1.png',
        breaking: 'assets/dock-thumbnails/template-2.png',
        bug: 'assets/dock-thumbnails/template-3.png',
      } as Record<string, string>,
      schema: {
        properties: {
          slots: {
            properties: Object.fromEntries(
              catalog.slots.map((slot) => [
                slot.id,
                {
                  title: slot.name,
                  properties: {
                    stateId: { enum: ['', ...slot.stateIds] },
                    data: { properties: {} },
                  },
                },
              ]),
            ),
          },
        },
      },
      customActions: ['transition.take', 'transition.patch', 'transition.out'].map((id) => ({
        id,
      })),
    },
    element: { getPlayoutSnapshot: () => ({ slots }) },
    renderCharacteristics: { resolution: { width: 1920, height: 1080 } },
  };
  copy.action.mockImplementation(async (id, payload) => {
    if (id === 'transition.take') slots[payload.slotId] = { current: { stateId: payload.stateId } };
    if (id === 'transition.out') delete slots[payload.slotId];
  });
  return { copy, slots };
}

function nativePlayer(id: string, stepCount = 3) {
  return {
    ...testPlayer(),
    manifest: {
      name: `${id} native template`,
      stepCount,
      schema: { properties: { [`${id}Text`]: { type: 'string', default: `${id} default` } } },
      customActions: [
        { id: `${id}-only`, name: `${id} native action`, schema: { properties: {} } },
      ],
    },
    play: vi.fn(async () => ({ currentStep: 0 })),
    stop: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    action: vi.fn(async () => ({})),
    renderCharacteristics: { resolution: { width: 1920, height: 1080 } },
  };
}

function undecodableNativePlayer(id: string) {
  const image = Object.assign(new TestNode('img'), {
    complete: true,
    naturalWidth: 0,
    naturalHeight: 0,
    decode: vi.fn(async () => {
      throw new Error('Invalid image bytes');
    }),
  });
  image.src = 'http://127.0.0.1:4321/control/operator/image.png';
  const shadow = new TestNode();
  shadow.append(image);
  return Object.assign(nativePlayer(id), {
    element: Object.assign(new TestNode(), { shadowRoot: shadow }),
  });
}

function nativeSnapshot(active = 'red', revision = 1, catalogId = 'plain-set') {
  return {
    ...snapshot('native-set', [{ revision, command: { kind: 'play', delta: 1 } }], true),
    revision,
    manifestRevision: revision,
    manifestUrl: `/package/${active}.ograf.json`,
    dockTemplates: {
      id: catalogId,
      activeTemplateId: active,
      templates: ['red', 'blue'].map((id) => ({
        id,
        name: `${id} full native template name`,
        manifestUrl: `/control/operator/candidates/${id}/${id}.ograf.json`,
        thumbnailUrl: `/control/operator/candidates/${id}/thumbnail.png`,
      })),
    },
  };
}

describe('shared playout startup recovery', () => {
  let nodes: Map<string, TestNode>;
  let dom: TestNode;
  let source: TestEventSource;
  let fetchState: ReturnType<typeof vi.fn>;
  let storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn> };
  const node = (selector: string) => nodes.get(selector)!;
  const nativeDeck = (kind: string) =>
    node('#operator-fields')
      .querySelectorAll('fieldset')
      .find((item) => item.className === 'dock-native-deck' && item.dataset.deck === kind)!;
  const nativeTake = () =>
    node('#dock-transport')
      .querySelectorAll('button')
      .find((item) => item.id === 'dock-program-take')!;
  const inputByClass = (parent: TestNode, className: string) =>
    parent
      .querySelectorAll('input')
      .find((input) => input.className.split(/\s+/).includes(className))!;
  const transportButton = (deck: string, caption: string) =>
    node('#dock-transport')
      .querySelectorAll('button')
      .find(
        (button) => (button.dataset.deck ?? 'program') === deck && button.textContent === caption,
      )!;
  const mountFieldDecks = async (
    properties: Record<string, Record<string, unknown>>,
    required: string[] = [],
  ) => {
    dom.documentElement.dataset.dock = '';
    const make = () => ({
      ...nativePlayer('red'),
      manifest: {
        name: 'Field controls',
        stepCount: 3,
        customActions: [],
        schema: { type: 'object', properties, required },
      },
    });
    const program = make();
    const local = make();
    mountGraphic.mockResolvedValueOnce(program).mockResolvedValueOnce(local);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    return { program, local, preview: nativeDeck('preview'), programFields: nativeDeck('program') };
  };

  beforeEach(() => {
    vi.resetModules();
    mountGraphic.mockReset();
    nodes = new Map(
      [
        '#layout',
        '#title',
        '#stage',
        '#status',
        '#feedback',
        '#error',
        '#retry-preview',
        '#controls',
        '#dock-transport',
        '#operator-fields',
        '#move-controls',
        '#preview-step',
        '#fullscreen',
        '#viewer-sync-control',
        '#sync-viewers',
        '#independent-status',
        '#shared-pointer',
        '#preview-stage',
        '#preview-state',
        '#program-state',
        '#dock-templates',
        '#dock-templates-position',
        '#dock-templates-toggle',
        '#dock-templates-chevron',
        '#dock-templates-resize',
        '#dock-template-list',
        '#dock-workflow',
      ].map((selector) => [selector, new TestNode()]),
    );
    node('#controls').append(
      node('#move-controls'),
      node('#preview-step'),
      node('#fullscreen'),
      node('#dock-transport'),
      node('#viewer-sync-control'),
      node('#independent-status'),
      node('#operator-fields'),
    );
    node('#layout').append(node('#stage'), node('#feedback'), node('#controls'));
    source = new TestEventSource();
    fetchState = vi.fn();
    storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
    dom = Object.assign(new TestNode('document'), {
      querySelector: node,
      documentElement: new TestNode('html'),
      createElement: (tag: string) => new TestNode(tag),
    });
    vi.stubGlobal('document', dom);
    vi.stubGlobal(
      'window',
      Object.assign(new TestNode('window'), {
        innerWidth: 1200,
        innerHeight: 600,
        localStorage: storage,
      }),
    );
    vi.stubGlobal('location', {
      search: '',
      href: 'http://127.0.0.1:4321/control/operator/?dock=1',
    });
    vi.stubGlobal(
      'Option',
      class extends TestNode {
        constructor(text: string, value: string) {
          super('option');
          this.textContent = text;
          this.value = value;
        }
      },
    );
    vi.stubGlobal(
      'EventSource',
      Object.assign(
        function () {
          return source;
        },
        { OPEN: TestEventSource.OPEN },
      ),
    );
    vi.stubGlobal('fetch', fetchState);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('cleans up a 550 load failure and retries the latest history without writing a command', async () => {
    const player = testPlayer();
    mountGraphic
      .mockImplementationOnce(async () => {
        node('#stage').children.push('partial player');
        throw new Error('load failed (550): Markets: Isolated supervisor did not connect.');
      })
      .mockResolvedValueOnce(player);
    const response = Promise.withResolvers<{ ok: boolean; json(): unknown }>();
    fetchState.mockReturnValueOnce(response.promise);

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => {
      expect(node('#retry-preview').hidden).toBe(false);
      expect(node('#error').textContent).toContain('Isolated supervisor did not connect');
    });
    expect(node('#status').textContent).toBe('Preview failed to load.');
    expect(node('#stage').children).toEqual([]);

    source.emit('command', { publicationId: 'current', ...update });
    node('#retry-preview').click();
    await vi.waitFor(() =>
      expect(fetchState).toHaveBeenCalledWith('./state', {
        cache: 'no-store',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(node('#status').textContent).toBe('Retrying preview…');
    source.emit('command', {
      publicationId: 'current',
      revision: 3,
      command: { kind: 'play', goto: 3 },
    });
    response.resolve({ ok: true, json: () => snapshot('current', [seed, update]) });
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('3'));

    expect(fetchState).toHaveBeenCalledTimes(1);
    expect(mountGraphic).toHaveBeenCalledTimes(2);
    expect(player.play.mock.calls).toEqual([[{ delta: 1, skipAnimation: true }], [{ goto: 3 }]]);
    expect(player.update).toHaveBeenCalledExactlyOnceWith(
      { headline: 'Latest headline' },
      { skipAnimation: true },
    );
    expect(node('#status').textContent).toBe('Connected as viewer');
    expect(node('#feedback').hidden).toBe(true);
    expect(node('#error').hidden).toBe(true);
    expect(node('#retry-preview').hidden).toBe(true);
  });

  it('aborts a pending retry when a newer publication arrives', async () => {
    const player = testPlayer();
    mountGraphic.mockRejectedValueOnce(new Error('old load failed')).mockResolvedValueOnce(player);
    let retrySignal: AbortSignal | undefined;
    fetchState.mockImplementationOnce((_url, options: { signal: AbortSignal }) => {
      retrySignal = options.signal;
      return new Promise((_resolve, reject) =>
        retrySignal?.addEventListener('abort', () => reject(new Error('stale retry aborted'))),
      );
    });

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('old'));
    await vi.waitFor(() => expect(node('#retry-preview').hidden).toBe(false));
    node('#retry-preview').click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledTimes(1));
    source.emit('snapshot', snapshot('replacement'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));

    expect(retrySignal?.aborted).toBe(true);
    expect(mountGraphic.mock.calls.map(([options]) => options.manifestUrl)).toEqual([
      '/package/old.ograf.json',
      '/package/replacement.ograf.json',
    ]);
    expect(player.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(node('#error').hidden).toBe(true);
    expect(node('#retry-preview').hidden).toBe(true);
  });

  it('opens, moves and dismisses the native-style operator popup without showing the revision', async () => {
    const player = {
      ...testPlayer(),
      manifest: {
        name: 'Headline',
        stepCount: 2,
        schema: { properties: { headline: { title: 'Headline', type: 'string' } } },
      },
      renderCharacteristics: { resolution: { width: 1920, height: 1080 } },
    };
    player.play.mockResolvedValue({ currentStep: 0 });
    mountGraphic.mockResolvedValueOnce(player);

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current', [seed], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    const controls = node('#controls');
    expect(controls.hidden).toBe(true);
    expect(node('#status').hidden).toBe(true);
    expect(node('#preview-step').textContent).toBe('Step 1 of 2');
    expect(parseFloat(node('#stage').style.getPropertyValue('--graphic-width'))).toBeCloseTo(
      1066.667,
    );

    const preventDefault = vi.fn();
    node('#layout').emit('contextmenu', {
      target: node('#stage'),
      clientX: 100,
      clientY: 100,
      preventDefault,
    });
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(controls.hidden).toBe(false);
    expect(controls.style).toMatchObject({ left: '100px', top: '100px' });
    const fields = node('#operator-fields');
    expect(fields.querySelectorAll('button').map((button) => button.textContent)).toEqual([
      '⏮ Back',
      'Next ⏭',
      'Take Out',
      'Update data',
    ]);
    const label = fields.querySelectorAll('label')[0]!;
    expect(label.className).toBe('preview-data-row');
    expect(label.children[0]).toMatchObject({ tag: 'span', textContent: 'Headline' });

    const handle = node('#move-controls');
    handle.emit('pointerdown', {
      button: 0,
      isPrimary: true,
      pointerId: 1,
      clientX: 100,
      clientY: 100,
    });
    expect(handle.hasPointerCapture(1)).toBe(true);
    handle.emit('pointermove', { pointerId: 1, clientX: 2000, clientY: 2000 });
    expect(controls.style).toMatchObject({ left: '856px', top: '386px' });
    handle.emit('pointerup', { pointerId: 1 });
    expect(handle.hasPointerCapture(1)).toBe(false);

    node('#layout').emit('pointerdown', { button: 0, target: node('#stage') });
    expect(controls.hidden).toBe(true);
    dom.emit('keydown', {
      key: 'd',
      target: { closest: () => fields.querySelectorAll('input')[0] },
    });
    expect(controls.hidden).toBe(true);
    dom.emit('keydown', { key: 'D', target: node('#stage') });
    expect(controls.hidden).toBe(false);
    dom.emit('keydown', { key: 'Escape', target: node('#stage') });
    expect(controls.hidden).toBe(true);
  });

  it('shows off air after the last coordinated lane leaves', async () => {
    const slots = { headline: { current: 'standard' } };
    const player = { ...testPlayer(), element: { getPlayoutSnapshot: () => ({ slots }) } };
    player.play.mockResolvedValue({ currentStep: 0 });
    player.action.mockImplementation(async () => {
      slots.headline.current = '';
    });
    mountGraphic.mockResolvedValueOnce(player);

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(node('#preview-step').textContent).toBe('Step 1');

    source.emit('command', {
      publicationId: 'current',
      revision: 2,
      command: { kind: 'action', actionId: 'transition.out', payload: { slotId: 'headline' } },
    });
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('2'));
    expect(node('#preview-step').textContent).toBe('Off air');
  });

  it('opens a read-only viewer popup with no operator commands', async () => {
    mountGraphic.mockResolvedValueOnce(testPlayer());
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(node('#controls').hidden).toBe(true);
    node('#layout').emit('contextmenu', { target: node('#stage'), clientX: 40, clientY: 40 });
    expect(node('#controls').hidden).toBe(false);
    expect(node('#operator-fields').children).toEqual([]);
    expect(fetchState).not.toHaveBeenCalled();
    dom.emit('keydown', { key: 'Escape' });
    expect(node('#controls').hidden).toBe(true);
  });

  it('gives a dock operator open controls and a local preview copy with its own buttons', async () => {
    dom.documentElement.dataset.dock = '';
    const sized = { renderCharacteristics: { resolution: { width: 1920, height: 1080 } } };
    const program = { ...testPlayer(), ...sized };
    const copy = { ...testPlayer(), ...sized };
    program.play.mockResolvedValue({ currentStep: 0 });
    copy.play.mockResolvedValue({ currentStep: 0 });
    mountGraphic.mockResolvedValueOnce(program).mockResolvedValueOnce(copy);
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 2 }) });
    await import('./shared-playout.js');
    const controls = node('#controls');
    expect(controls.hidden).toBe(true);
    source.emit('snapshot', snapshot('current', [seed], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(controls.hidden).toBe(false);
    expect(mountGraphic.mock.calls.map(([options]) => options.container)).toEqual([
      node('#stage'),
      node('#preview-stage'),
    ]);
    expect(node('#layout').dataset.preview).toBe('');
    for (const monitor of ['#stage', '#preview-stage'])
      expect(parseFloat(node(monitor).style.getPropertyValue('--graphic-width'))).toBeCloseTo(
        426.667,
      );
    expect(node('#preview-state').textContent).toBe('Empty');
    expect(node('#program-state').textContent).toBe('Step 1');

    node('#layout').emit('contextmenu', { target: node('#stage'), clientX: 100, clientY: 100 });
    node('#move-controls').emit('pointerdown', { button: 0, isPrimary: true, pointerId: 1 });
    expect(controls.style).toMatchObject({ left: '', top: '' });
    expect(node('#move-controls').hasPointerCapture(1)).toBe(false);
    node('#layout').emit('pointerdown', { button: 0, target: node('#stage') });
    dom.emit('keydown', { key: 'Escape', target: node('#stage') });
    dom.emit('keydown', { key: 'd', target: node('#stage') });
    expect(controls.hidden).toBe(false);

    const buttons = node('#dock-transport').querySelectorAll('button');
    expect(node('#operator-fields').querySelectorAll('button')).toEqual([]);
    expect(
      buttons.map((button) => [
        button.dataset.deck ?? 'program',
        button.textContent,
        button.disabled,
      ]),
    ).toEqual([
      ['preview', '⏮ Back', true],
      ['preview', 'Take In ▶', false],
      ['preview', 'Take Out', false],
      ['program', '⏮ Back', false],
      ['program', 'Next ⏭', false],
      ['program', 'Take Out', false],
    ]);

    buttons[1]!.click();
    await vi.waitFor(() => expect(node('#preview-state').textContent).toBe('Step 1'));
    expect(buttons[1]!.textContent).toBe('Next ⏭');
    expect(copy.play).toHaveBeenCalledExactlyOnceWith({ delta: 1 });
    expect(program.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(fetchState).not.toHaveBeenCalled();

    buttons[5]!.click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    const [url, request] = fetchState.mock.calls[0]!;
    expect(url).toBe('./command');
    expect(JSON.parse(request.body)).toMatchObject({
      publicationId: 'current',
      expectedRevision: 1,
      command: { kind: 'stop' },
    });
    expect(copy.stop).not.toHaveBeenCalled();
    expect(program.stop).not.toHaveBeenCalled();
  });

  it('keeps the shared controls when the dock preview copy fails to load', async () => {
    dom.documentElement.dataset.dock = '';
    const program = testPlayer();
    program.play.mockResolvedValue({ currentStep: 0 });
    mountGraphic.mockResolvedValueOnce(program).mockRejectedValueOnce(new Error('no room'));
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current', [seed], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(node('#error').textContent).toBe('Preview: no room');
    expect(node('#layout').dataset.preview).toBeUndefined();
    expect(
      node('#dock-transport')
        .querySelectorAll('button')
        .map((button) => [button.dataset.deck ?? 'program', button.textContent]),
    ).toEqual([
      ['program', '⏮ Back'],
      ['program', 'Next ⏭'],
      ['program', 'Take Out'],
    ]);
  });

  it('groups full-name cards by lane and previews a chosen state without taking Program', async () => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    const local = coordinatedPlayer();
    program.slots.headline = { current: { stateId: 'standard' } };
    mountGraphic.mockResolvedValueOnce(program.copy).mockResolvedValueOnce(local.copy);
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 1 }) });
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));

    expect(node('#dock-templates').hidden).toBe(false);
    const groups = node('#dock-template-list').children as TestNode[];
    expect(groups.map((group) => group.dataset.slotId)).toEqual(['headline', 'corner']);
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(cards.map((card) => card.dataset.stateId)).toEqual(['standard', 'breaking', 'logo']);
    expect(cards[0]!.querySelectorAll('span')[0]!.textContent).toBe(
      'Regular lower third with the full template name',
    );
    expect(cards[0]!.querySelectorAll('img')[0]!.src).toBe(
      'http://127.0.0.1:4321/package/assets/dock-thumbnails/template-1.png',
    );
    expect(cards[0]!.dataset.program).toBe('true');

    cards[1]!.click();
    await vi.waitFor(() => expect(cards[1]!.dataset.preview).toBe('true'));
    expect(local.copy.action).toHaveBeenCalledExactlyOnceWith(
      'transition.take',
      { slotId: 'headline', stateId: 'breaking' },
      {},
    );
    expect(program.copy.action).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    expect(cards[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(cards[0]!.dataset.program).toBe('true');
    expect(node('#operator-fields').querySelectorAll('select')[1]!.value).toBe('breaking');

    const take = transportButton('program', 'Take');
    take.click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchState.mock.calls[0]![1].body).command).toEqual({
      kind: 'action',
      actionId: 'transition.take',
      payload: { slotId: 'headline', stateId: 'breaking' },
    });
  });

  it('keeps cards and lane/state dropdowns synchronized without making dropdown changes a Take', async () => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    const local = coordinatedPlayer();
    mountGraphic.mockResolvedValueOnce(program.copy).mockResolvedValueOnce(local.copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    cards[2]!.click();
    await vi.waitFor(() => expect(cards[2]!.dataset.preview).toBe('true'));
    expect(local.copy.action).toHaveBeenCalledExactlyOnceWith(
      'transition.take',
      { slotId: 'corner', stateId: 'logo' },
      {},
    );
    const lane = node('#operator-fields').querySelectorAll('select')[0]!;
    expect(lane.value).toBe('corner');
    lane.value = 'headline';
    lane.emit('change');
    const state = node('#operator-fields').querySelectorAll('select')[1]!;
    state.value = 'standard';
    state.emit('change');
    expect(cards[0]!.dataset.selected).toBe('true');
    expect(cards[2]!.dataset.selected).toBe('false');
    expect(cards[2]!.dataset.preview).toBe('true');
    expect(local.copy.action).toHaveBeenCalledTimes(1);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('collapses the dock rail accessibly and sizes monitors to the remaining dock width', async () => {
    dom.documentElement.dataset.dock = '';
    Object.assign(window, { innerWidth: 400 });
    node('#stage').boundsWidth = 175;
    const program = coordinatedPlayer();
    mountGraphic
      .mockResolvedValueOnce(program.copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    expect(node('#layout').dataset.templates).toBe('collapsed');
    expect(node('#dock-templates-toggle').getAttribute('aria-expanded')).toBe('false');
    expect(node('#stage').style.getPropertyValue('--graphic-width')).toBe('175px');
    node('#dock-templates-toggle').click();
    expect(node('#layout').dataset.templates).toBe('expanded');
    expect(node('#dock-templates-toggle').getAttribute('aria-expanded')).toBe('true');
    node('#stage').boundsWidth = 155;
    (window as unknown as TestNode).emit('resize');
    expect(node('#stage').style.getPropertyValue('--graphic-width')).toBe('155px');
    node('#dock-templates-toggle').click();
    expect(node('#layout').dataset.templates).toBe('collapsed');
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('refits Single Preview to the visible monitor as the sidebar moves, using the preview resolution', async () => {
    const observers = new Map<TestNode, () => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly resize: () => void) {}
        observe(target: TestNode) {
          observers.set(target, this.resize);
        }
      },
    );
    dom.documentElement.dataset.dock = '';
    restoreSingleWorkflow('program');
    const program = nativePlayer('red');
    const preview = nativePlayer('red');
    const wide = nativePlayer('blue');
    wide.renderCharacteristics.resolution = { width: 2720, height: 900 };
    const monitor = node('#preview-stage');
    monitor.boundsWidth = 506;
    Object.assign(window, { innerWidth: 670, innerHeight: 900 });
    mountGraphic
      .mockResolvedValueOnce(program)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce(wide);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    const graphicWidth = () => parseFloat(monitor.style.getPropertyValue('--graphic-width'));
    expect(graphicWidth()).toBe(506);
    monitor.boundsWidth = 414;
    observers.get(monitor)?.();
    expect(graphicWidth()).toBe(414);
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    monitor.boundsWidth = 506;
    Object.assign(window, { innerHeight: 360 });
    observers.get(monitor)?.();
    expect(graphicWidth()).toBeCloseTo((144 * 2720) / 900);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('keeps the preferred dock width while the window or Templates pane shrinks', async () => {
    dom.documentElement.dataset.dock = '';
    const viewport = window as unknown as TestNode & { innerWidth: number };
    viewport.innerWidth = 578;
    const program = coordinatedPlayer();
    mountGraphic
      .mockResolvedValueOnce(program.copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));

    const divider = node('#dock-templates-resize');
    const rail = node('#dock-templates');
    const toggle = node('#dock-templates-toggle');
    const layout = node('#layout');
    const width = () => layout.style.getPropertyValue('--dock-templates-width');
    expect(width()).toBe('164px');
    toggle.click();
    rail.boundsWidth = 164;
    divider.emit('pointerdown', { pointerId: 1, button: 0, isPrimary: true, clientX: 160 });
    expect(divider.hasPointerCapture(1)).toBe(true);
    divider.emit('pointermove', { pointerId: 1, clientX: 230 });
    expect(width()).toBe('234px');
    expect(divider.getAttribute('aria-valuenow')).toBe('234');
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    divider.emit('lostpointercapture');
    expect(storage.setItem).toHaveBeenLastCalledWith(
      'ograf-dock-templates',
      JSON.stringify({ width: 234, collapsed: false, position: 'left' }),
    );
    divider.emit('pointermove', { pointerId: 1, clientX: 190 });
    expect(width()).toBe('234px');

    toggle.click();
    expect(storage.setItem).toHaveBeenLastCalledWith(
      'ograf-dock-templates',
      JSON.stringify({ width: 234, collapsed: true, position: 'left' }),
    );
    toggle.click();
    expect(width()).toBe('234px');
    viewport.innerWidth = 360;
    viewport.emit('resize');
    expect(width()).toBe('162px');
    viewport.innerWidth = 578;
    viewport.emit('resize');
    expect(width()).toBe('234px');
    expect(storage.setItem).toHaveBeenCalledTimes(4);
    divider.emit('keydown', { key: 'End' });
    expect(storage.setItem).toHaveBeenLastCalledWith(
      'ograf-dock-templates',
      JSON.stringify({ width: 260, collapsed: false, position: 'left' }),
    );
    expect(width()).toBe('260px');
    expect(divider.getAttribute('aria-valuemax')).toBe('260');
  });

  it.each([
    { width: 230, collapsed: true, expected: 'collapsed', position: undefined },
    { width: 230, collapsed: false, expected: 'expanded', position: 'invalid' },
    { width: 230, collapsed: true, expected: 'collapsed', position: 'right' },
    { width: 230, collapsed: false, expected: 'expanded', position: 'right' },
  ])('restores a saved $expected Templates sidebar without writing on load', async (preference) => {
    dom.documentElement.dataset.dock = '';
    Object.assign(window, { innerWidth: 578 });
    storage.getItem.mockImplementation((key) =>
      key === 'ograf-dock-templates' ? JSON.stringify(preference) : null,
    );
    mountGraphic
      .mockResolvedValueOnce(coordinatedPlayer().copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.templates).toBe(preference.expected));
    const side = preference.position === 'right' ? 'right' : 'left';
    expect(node('#dock-templates-position').value).toBe(side);
    expect(node('#layout').dataset.templatesPosition).toBe(side);
    expect(node('#layout').style.getPropertyValue('--dock-templates-width')).toBe('230px');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('moves the navigation pane and resizes its inner edge without cueing either monitor', async () => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    const local = coordinatedPlayer();
    mountGraphic.mockResolvedValueOnce(program.copy).mockResolvedValueOnce(local.copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    const layout = node('#layout');
    await vi.waitFor(() => expect(layout.dataset.templates).toBe('expanded'));
    const position = node('#dock-templates-position');
    const divider = node('#dock-templates-resize');
    const rail = node('#dock-templates');
    const chevron = node('#dock-templates-chevron');
    expect(position.value).toBe('left');
    position.value = 'right';
    position.emit('change');
    expect(layout.dataset.templatesPosition).toBe('right');
    expect(chevron.textContent).toBe('▶');
    rail.boundsWidth = 164;
    divider.emit('pointerdown', { pointerId: 1, button: 0, isPrimary: true, clientX: 1036 });
    divider.emit('pointermove', { pointerId: 1, clientX: 1000 });
    divider.emit('lostpointercapture');
    expect(divider.getAttribute('aria-valuenow')).toBe('200');
    rail.boundsWidth = 200;
    divider.emit('keydown', { key: 'ArrowLeft' });
    expect(divider.getAttribute('aria-valuenow')).toBe('210');
    rail.boundsWidth = 210;
    divider.emit('keydown', { key: 'ArrowRight' });
    expect(divider.getAttribute('aria-valuenow')).toBe('200');
    node('#dock-templates-toggle').click();
    expect(chevron.textContent).toBe('◀');
    expect(storage.setItem).toHaveBeenLastCalledWith(
      'ograf-dock-templates',
      JSON.stringify({ width: 200, collapsed: true, position: 'right' }),
    );
    position.value = 'left';
    position.emit('change');
    expect(layout.dataset.templates).toBe('collapsed');
    expect(chevron.textContent).toBe('▶');
    expect(layout.style.getPropertyValue('--dock-templates-width')).toBe('200px');
    expect(program.copy.action).not.toHaveBeenCalled();
    expect(local.copy.action).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('keeps the Templates sidebar interactive when local storage is unavailable', async () => {
    dom.documentElement.dataset.dock = '';
    Object.assign(window, { innerWidth: 578 });
    storage.getItem.mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    storage.setItem.mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    mountGraphic
      .mockResolvedValueOnce(coordinatedPlayer().copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.templates).toBe('collapsed'));
    node('#dock-templates-position').value = 'right';
    node('#dock-templates-position').emit('change');
    expect(node('#layout').dataset.templatesPosition).toBe('right');
    node('#dock-templates-toggle').click();
    expect(node('#layout').dataset.templates).toBe('expanded');
    node('#dock-templates-resize').emit('keydown', { key: 'End' });
    expect(node('#layout').style.getPropertyValue('--dock-templates-width')).toBe('260px');
  });

  it.each([
    'https://example.com/image.png',
    '//example.com/image.png',
    'data:image/png;base64,abc',
    '../image.png',
    'assets/dock-thumbnails/../image.png',
    'assets/dock-thumbnails/%2e%2e/image.png',
    'assets/dock-thumbnails/image.png?redirect=other',
    'assets/dock-thumbnails/image.svg',
  ])('ignores a thumbnail outside the generated PNG paths: %s', async (path) => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    program.copy.manifest.v_ografDockThumbnails.lower = path;
    mountGraphic
      .mockResolvedValueOnce(program.copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(cards[0]!.querySelectorAll('img')).toEqual([]);
    expect(cards[0]!.querySelectorAll('span')[0]!.textContent).toBe(
      'Regular lower third with the full template name',
    );
    expect(cards[1]!.querySelectorAll('img')).toHaveLength(1);
  });

  it('keeps names usable when thumbnails are missing or fail to load', async () => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    delete program.copy.manifest.v_ografDockThumbnails.lower;
    mountGraphic
      .mockResolvedValueOnce(program.copy)
      .mockResolvedValueOnce(coordinatedPlayer().copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(cards[0]!.querySelectorAll('img')).toEqual([]);
    const image = cards[1]!.querySelectorAll('img')[0]!;
    image.hidden = false;
    image.emit('error');
    expect(image.hidden).toBe(true);
    expect(cards[1]!.querySelectorAll('span')[0]!.textContent).toBe('Breaking news');
    expect(cards[1]!.disabled).toBe(false);
  });

  it('rehearses a standalone candidate and keeps native data, actions and Take targeted to its deck', async () => {
    dom.documentElement.dataset.dock = '';
    const red = nativePlayer('red');
    const initialPreview = nativePlayer('red');
    const blue = nativePlayer('blue', 5);
    mountGraphic
      .mockResolvedValueOnce(red)
      .mockResolvedValueOnce(initialPreview)
      .mockResolvedValueOnce(blue);
    fetchState.mockResolvedValue({
      ok: true,
      json: () => ({ publicationId: 'native-set', revision: 2 }),
    });
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(node('#dock-template-list').querySelectorAll('button')).toHaveLength(2);
    expect(nativeTake().disabled).toBe(true);
    expect(initialPreview.play).not.toHaveBeenCalled();
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    expect(blue.play).toHaveBeenCalledExactlyOnceWith({ delta: 1 });
    expect(red.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(initialPreview.dispose).toHaveBeenCalledOnce();
    expect(fetchState).not.toHaveBeenCalled();
    expect(node('#preview-state').textContent).toBe('Step 1 of 5');
    expect(node('#program-state').textContent).toBe('Step 1 of 3');
    const previewFields = nativeDeck('preview').querySelectorAll('input');
    const programFields = nativeDeck('program').querySelectorAll('input');
    expect(previewFields[0]!.value).toBe('blue default');
    expect(programFields[0]!.value).toBe('red default');
    expect(nativeDeck('preview').querySelectorAll('select')[0]!.value).toBe('blue-only');
    expect(nativeDeck('program').querySelectorAll('select')[0]!.value).toBe('red-only');
    previewFields[0]!.value = 'Blue edited for Take';
    previewFields[0]!.emit('input');
    nativeTake().click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(blue.update).toHaveBeenCalledWith({ blueText: 'Blue edited for Take' });
    expect(fetchState.mock.calls[0]![0]).toBe('./take-template');
    expect(JSON.parse(fetchState.mock.calls[0]![1].body)).toEqual({
      publicationId: 'native-set',
      expectedRevision: 1,
      templateId: 'blue',
      data: { blueText: 'Blue edited for Take' },
    });
    expect(red.update).not.toHaveBeenCalled();
    expect(red.stop).not.toHaveBeenCalled();
    expect(nativeTake().disabled).toBe(true);
  });

  it('retains local Preview while a stable publication switches Program at a new manifest revision', async () => {
    dom.documentElement.dataset.dock = '';
    const red = nativePlayer('red');
    const bluePreview = nativePlayer('blue');
    const blueProgram = nativePlayer('blue');
    mountGraphic
      .mockResolvedValueOnce(red)
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockResolvedValueOnce(bluePreview);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    const load = Promise.withResolvers<ReturnType<typeof nativePlayer>>();
    mountGraphic.mockReturnValueOnce(load.promise);
    source.emit('snapshot', nativeSnapshot('blue', 7));
    await vi.waitFor(() => expect(mountGraphic).toHaveBeenCalledTimes(4));
    expect(red.dispose).not.toHaveBeenCalled();
    expect(bluePreview.dispose).not.toHaveBeenCalled();
    expect(node('#stage').children).toHaveLength(1); // hidden replacement sits beside the old runtime
    load.resolve(blueProgram);
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('7'));
    expect(red.dispose).toHaveBeenCalledOnce();
    expect(blueProgram.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(bluePreview.dispose).not.toHaveBeenCalled();
    expect(bluePreview.play).toHaveBeenCalledTimes(1);
    expect(mountGraphic).toHaveBeenCalledTimes(4);
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(cards[1]!.dataset.preview).toBe('true');
    expect(cards[1]!.dataset.program).toBe('true');
    source.emit('command', { publicationId: 'native-set', revision: 8, command: { kind: 'stop' } });
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('8'));
    expect(blueProgram.stop).toHaveBeenCalledOnce();
    expect(bluePreview.stop).not.toHaveBeenCalled();
    expect(cards[1]!.dataset.preview).toBe('true');
    expect(cards[1]!.dataset.program).toBe('false');
  });

  it('lists an updated catalog without replaying or replacing Program', async () => {
    dom.documentElement.dataset.dock = '';
    const program = nativePlayer('red');
    const rehearsal = nativePlayer('red');
    const nextRehearsal = nativePlayer('red');
    mountGraphic
      .mockResolvedValueOnce(program)
      .mockResolvedValueOnce(rehearsal)
      .mockResolvedValueOnce(nextRehearsal);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(cards).toHaveLength(2);

    // Studio added a template and renamed one; Program is the same package at the same revision.
    const updated = nativeSnapshot('red', 1, 'plain-set-updated');
    updated.dockTemplates.templates[1]!.name = 'Renamed blue';
    updated.dockTemplates.templates.push({
      id: 'green',
      name: 'green full native template name',
      manifestUrl: '/control/operator/candidates/green/green.ograf.json',
      thumbnailUrl: '/control/operator/candidates/green/thumbnail.png',
    });
    source.emit('snapshot', updated);
    await vi.waitFor(() =>
      expect(node('#dock-template-list').querySelectorAll('button')).toHaveLength(3),
    );
    const listed = node('#dock-template-list').querySelectorAll('button');
    expect(listed.map((card) => card.dataset.templateId)).toEqual(['red', 'blue', 'green']);
    expect(listed[1]!.title).toBe('Preview Renamed blue');
    expect(listed[0]!.dataset.program).toBe('true');
    expect(program.dispose).not.toHaveBeenCalled();
    expect(program.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    // The rehearsal copy belonged to the replaced catalog.
    expect(rehearsal.dispose).toHaveBeenCalledOnce();
    expect(mountGraphic).toHaveBeenCalledTimes(3);
    cards[1]!.click();
    expect(mountGraphic).toHaveBeenCalledTimes(3);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('keeps authoritative Program and the last Preview after a candidate decode failure', async () => {
    dom.documentElement.dataset.dock = '';
    const red = nativePlayer('red');
    const previous = nativePlayer('red');
    const broken = undecodableNativePlayer('blue');
    mountGraphic
      .mockResolvedValueOnce(red)
      .mockResolvedValueOnce(previous)
      .mockResolvedValueOnce(broken);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(node('#error').textContent).toContain('could not be decoded'));
    expect(red.dispose).not.toHaveBeenCalled();
    expect(red.stop).not.toHaveBeenCalled();
    expect(previous.dispose).not.toHaveBeenCalled();
    expect(broken.dispose).toHaveBeenCalledOnce();
    expect(broken.play).not.toHaveBeenCalled();
    expect(nativeTake().disabled).toBe(true);
    nativeTake().click();
    expect(fetchState).not.toHaveBeenCalled();
    expect(node('#layout').dataset.revision).toBe('1');
  });

  it('refuses Take before a failed prepared-data update can replace Program', async () => {
    dom.documentElement.dataset.dock = '';
    const blue = nativePlayer('blue');
    blue.update.mockRejectedValueOnce(new Error('Replacement image could not be decoded'));
    mountGraphic
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockResolvedValueOnce(blue);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    const input = nativeDeck('preview').querySelectorAll('input')[0]!;
    input.value = 'Broken image source';
    input.emit('input');
    nativeTake().click();
    await vi.waitFor(() =>
      expect(node('#error').textContent).toContain('Replacement image could not be decoded'),
    );
    expect(fetchState).not.toHaveBeenCalled();
    expect(node('#layout').dataset.revision).toBe('1');
  });

  it('ignores stale rapid candidate loads and only prepares the latest selected template', async () => {
    dom.documentElement.dataset.dock = '';
    const stale = nativePlayer('blue');
    const latest = nativePlayer('red');
    const firstLoad = Promise.withResolvers<ReturnType<typeof nativePlayer>>();
    mountGraphic
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockReturnValueOnce(firstLoad.promise)
      .mockResolvedValueOnce(latest);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    cards[1]!.click();
    cards[0]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    firstLoad.resolve(stale);
    await vi.waitFor(() => expect(stale.dispose).toHaveBeenCalledOnce());
    expect(stale.play).not.toHaveBeenCalled();
    expect(latest.play).toHaveBeenCalledOnce();
    expect(nativeDeck('preview').querySelectorAll('input')[0]!.value).toBe('red default');
    expect(fetchState).not.toHaveBeenCalled();
  });

  it.each(['viewer', 'output'])(
    'stages same-URL retakes by manifest revision in the %s without a dock catalog',
    async (role) => {
      if (role === 'output') dom.documentElement.dataset.output = '';
      const first = nativePlayer('red');
      const replacement = nativePlayer('red');
      mountGraphic.mockResolvedValueOnce(first).mockResolvedValueOnce(replacement);
      await import('./shared-playout.js');
      const initial = { ...nativeSnapshot(), canControl: false, dockTemplates: undefined };
      source.emit('snapshot', initial);
      await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
      source.emit('snapshot', {
        ...initial,
        ...nativeSnapshot('red', 9),
        canControl: false,
        dockTemplates: undefined,
      });
      await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('9'));
      expect(first.dispose).toHaveBeenCalledOnce();
      expect(replacement.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
      expect(node('#dock-template-list').children).toEqual([]);
      expect(node('#controls').hidden).toBe(true);
      expect(fetchState).not.toHaveBeenCalled();
    },
  );

  it('retains the old Program visual if the authoritative replacement image fails to decode', async () => {
    const first = nativePlayer('red');
    const broken = undecodableNativePlayer('blue');
    mountGraphic.mockResolvedValueOnce(first).mockResolvedValueOnce(broken);
    await import('./shared-playout.js');
    source.emit('snapshot', { ...nativeSnapshot(), canControl: false, dockTemplates: undefined });
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    source.emit('snapshot', {
      ...nativeSnapshot('blue', 4),
      canControl: false,
      dockTemplates: undefined,
    });
    await vi.waitFor(() => expect(node('#error').textContent).toContain('could not be decoded'));
    expect(first.dispose).not.toHaveBeenCalled();
    expect(first.stop).not.toHaveBeenCalled();
    expect(node('#retry-preview').hidden).toBe(false);
  });

  it('blocks duplicate preview clicks and retires old cards as soon as a publication changes', async () => {
    dom.documentElement.dataset.dock = '';
    const program = coordinatedPlayer();
    const local = coordinatedPlayer();
    const pending = Promise.withResolvers<void>();
    local.copy.action.mockReturnValueOnce(pending.promise);
    mountGraphic.mockResolvedValueOnce(program.copy).mockResolvedValueOnce(local.copy);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('old', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    cards[1]!.click();
    cards[2]!.click();
    expect(local.copy.action).toHaveBeenCalledTimes(1);
    expect(cards.every((card) => card.disabled)).toBe(true);
    const next = coordinatedPlayer();
    mountGraphic.mockResolvedValueOnce(next.copy).mockResolvedValueOnce(coordinatedPlayer().copy);
    source.emit('snapshot', { ...snapshot('new', [], true), manifestUrl: '/new/set.ograf.json' });
    expect(node('#dock-templates').hidden).toBe(true);
    cards[0]!.click();
    expect(local.copy.action).toHaveBeenCalledTimes(1);
    pending.resolve();
    await vi.waitFor(() => expect(program.copy.dispose).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(node('#dock-templates').hidden).toBe(false));
    const newCards = node('#dock-template-list').querySelectorAll('button');
    expect(newCards[0]).not.toBe(cards[0]);
    expect(newCards[0]!.querySelectorAll('img')[0]!.src).toBe(
      'http://127.0.0.1:4321/new/assets/dock-thumbnails/template-1.png',
    );
    cards[0]!.click();
    expect(next.copy.action).not.toHaveBeenCalled();
    expect(local.copy.action).toHaveBeenCalledTimes(1);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it.each(['viewer', 'operator', 'output'])(
    'does not show a thumbnail rail in the %s page',
    async (role) => {
      if (role === 'output') dom.documentElement.dataset.output = '';
      mountGraphic.mockResolvedValueOnce(coordinatedPlayer().copy);
      await import('./shared-playout.js');
      source.emit('snapshot', snapshot('set', [], role === 'operator'));
      await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
      expect(node('#dock-templates').hidden).toBe(true);
      expect(node('#dock-template-list').children).toEqual([]);
      expect(mountGraphic).toHaveBeenCalledTimes(1);
    },
  );

  it('shows a dock viewer the shared session alone', async () => {
    dom.documentElement.dataset.dock = '';
    mountGraphic.mockResolvedValueOnce(testPlayer());
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(mountGraphic).toHaveBeenCalledOnce();
    expect(node('#layout').dataset.preview).toBeUndefined();
    expect(node('#controls').hidden).toBe(false);
  });

  it('keeps the controls closed on the output link and reports a fault to the console', async () => {
    dom.documentElement.dataset.output = '';
    const fault = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mountGraphic
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValueOnce(testPlayer());
    try {
      await import('./shared-playout.js');
      source.emit('snapshot', snapshot('failing'));
      await vi.waitFor(() =>
        expect(fault).toHaveBeenCalledExactlyOnceWith(
          'OGraf Live output:',
          expect.objectContaining({ message: 'load failed' }),
        ),
      );
      source.emit('snapshot', snapshot('current'));
      await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
      node('#layout').emit('contextmenu', { target: node('#stage'), clientX: 40, clientY: 40 });
      expect(node('#controls').hidden).toBe(true);
      dom.emit('keydown', { key: 'd', target: node('#stage') });
      expect(node('#controls').hidden).toBe(true);
      expect(fault).toHaveBeenCalledOnce();
    } finally {
      fault.mockRestore();
    }
  });

  it('applies live input in journal order and places the synced pointer in the graphic', async () => {
    const arrivals: string[] = [];
    const player = {
      ...testPlayer(),
      update: vi.fn(() => arrivals.push('update')),
      element: {
        getBoundingClientRect: () => ({ left: 10, top: 20, width: 400, height: 200 }),
        toggleAttribute: vi.fn(),
        setSharedInputHandler: vi.fn(),
        applySharedInput: vi.fn((input: { type: string }) => arrivals.push(input.type)),
      },
    };
    mountGraphic.mockResolvedValue(player);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(player.element.toggleAttribute).toHaveBeenLastCalledWith('inert', true);
    expect(player.element.setSharedInputHandler).not.toHaveBeenCalled();

    source.emit('command', { ...update, publicationId: 'current' });
    const input = {
      publicationId: 'current',
      sequence: 1,
      syncVersion: 0,
      clientId: 'operator',
      input: { type: 'pointer-move', position: { x: 0.25, y: 0.5 } },
    };
    source.emit('input', input);
    await vi.waitFor(() => expect(arrivals).toEqual(['update', 'pointer-move']));
    expect(node('#shared-pointer').hidden).toBe(false);
    expect(node('#shared-pointer').style.left).toBe('110px');
    expect(node('#shared-pointer').style.top).toBe('120px');

    source.emit('input', { ...input, sequence: 2, input: { type: 'pointer-leave' } });
    await vi.waitFor(() => expect(node('#shared-pointer').hidden).toBe(true));
    source.emit(
      'snapshot',
      snapshot('current', [seed, update], false, { syncViewers: false, syncVersion: 1 }),
    );
    source.emit('input', { ...input, sequence: 3, syncVersion: 1 });
    await vi.waitFor(() => expect(node('#layout').dataset.role).toBe('independent'));
    expect(arrivals).toEqual(['update', 'pointer-move', 'pointer-leave']);
    expect(player.element.toggleAttribute).toHaveBeenLastCalledWith('inert', false);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('forks the existing viewer, ignores shared changes while independent and replays on resync', async () => {
    const independentPlayer = testPlayer();
    const restoredPlayer = testPlayer();
    mountGraphic.mockResolvedValueOnce(independentPlayer).mockResolvedValueOnce(restoredPlayer);
    const later = {
      revision: 3,
      command: { kind: 'update', data: { headline: 'Operator while independent' } },
    };
    const liveFeed = {
      publicationId: 'current',
      sequence: 1,
      target: { kind: 'graphic' },
      data: { source: 'Operator feed' },
    };

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current'));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    source.emit('command', { publicationId: 'current', ...update });
    source.emit(
      'snapshot',
      snapshot('current', [seed, update], false, {
        syncViewers: false,
        syncVersion: 1,
      }),
    );
    source.emit('command', { publicationId: 'current', ...later });
    source.emit('feed', liveFeed);
    await vi.waitFor(() => expect(node('#layout').dataset.role).toBe('independent'));
    expect(node('#sync-viewers').checked).toBe(false);
    expect(node('#viewer-sync-control').hidden).toBe(true);
    expect(node('#independent-status').hidden).toBe(false);
    expect(mountGraphic).toHaveBeenCalledTimes(1);
    expect(independentPlayer.update).toHaveBeenCalledExactlyOnceWith(
      { headline: 'Latest headline' },
      {},
    );

    source.readyState = 0;
    source.emit('error', {});
    const takeOut = node('#operator-fields')
      .querySelectorAll('button')
      .find((button) => button.textContent === 'Take Out')!;
    expect(takeOut.disabled).toBe(false);
    takeOut.click();
    await vi.waitFor(() => expect(independentPlayer.stop).toHaveBeenCalledExactlyOnceWith({}));
    source.readyState = TestEventSource.OPEN;
    source.emit(
      'snapshot',
      snapshot('current', [seed, update, later], false, {
        syncViewers: false,
        syncVersion: 1,
        feeds: [liveFeed],
      }),
    );
    await vi.waitFor(() => expect(node('#status').textContent).toBe('Independent viewer'));
    expect(mountGraphic).toHaveBeenCalledTimes(1);
    expect(fetchState).not.toHaveBeenCalled();

    source.emit(
      'snapshot',
      snapshot('current', [seed, update, later], false, {
        syncViewers: true,
        syncVersion: 2,
        feeds: [liveFeed],
      }),
    );
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('3'));
    expect(node('#layout').dataset.role).toBe('viewer');
    expect(node('#operator-fields').children).toEqual([]);
    expect(independentPlayer.update).toHaveBeenCalledTimes(1);
    expect(independentPlayer.dispose).toHaveBeenCalledOnce();
    expect(restoredPlayer.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(restoredPlayer.update.mock.calls).toEqual([
      [{ headline: 'Latest headline' }, { skipAnimation: true }],
      [{ headline: 'Operator while independent' }, { skipAnimation: true }],
      [{ source: 'Operator feed' }, { skipAnimation: true }],
    ]);
  });

  it('posts the operator mode separately and keeps operator rendering authoritative', async () => {
    const player = testPlayer();
    mountGraphic.mockResolvedValueOnce(player);
    fetchState.mockResolvedValueOnce({
      ok: true,
      json: () => ({ syncViewers: false, syncVersion: 1 }),
    });

    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('current', [seed], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(node('#viewer-sync-control').hidden).toBe(false);
    expect(node('#sync-viewers').checked).toBe(true);
    node('#sync-viewers').checked = false;
    node('#sync-viewers').emit('change');
    await vi.waitFor(() =>
      expect(fetchState).toHaveBeenCalledWith('./mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncViewers: false }),
      }),
    );
    expect(node('#sync-viewers').disabled).toBe(true);
    expect(node('#layout').dataset.syncViewers).toBe('true');

    source.emit(
      'snapshot',
      snapshot('current', [seed], true, { syncViewers: false, syncVersion: 1 }),
    );
    source.emit('command', { publicationId: 'current', ...update });
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('2'));
    expect(node('#layout').dataset.role).toBe('operator');
    expect(node('#sync-viewers').checked).toBe(false);
    expect(node('#sync-viewers').disabled).toBe(false);
    expect(player.update).toHaveBeenCalledExactlyOnceWith({ headline: 'Latest headline' }, {});
    expect(mountGraphic).toHaveBeenCalledTimes(1);
  });

  it('edits dock RGB with a native picker and exact hex while keeping Preview separate from Program', async () => {
    const { program, local, preview, programFields } = await mountFieldDecks({
      fill: { title: 'Team color', type: 'string', gddType: 'color-rrggbb', default: '#123456' },
    });
    const swatch = inputByClass(preview, 'dock-color-swatch');
    const hex = inputByClass(preview, 'dock-color-hex');
    expect(swatch.type).toBe('color');
    expect(swatch.value).toBe('#123456');
    expect(hex.value).toBe('#123456');
    expect(hex.name).toBe('fill');
    expect(hex.getAttribute('aria-label')).toBe('Team color hex');
    expect(
      preview
        .querySelectorAll('input')
        .some((input) => input.className.includes('dock-color-alpha')),
    ).toBe(false);
    swatch.value = '#00aaff';
    swatch.emit('input');
    expect(hex.value).toBe('#00aaff');
    hex.value = '#A1B2C3';
    hex.emit('input');
    expect(hex.value).toBe('#a1b2c3');
    expect(swatch.value).toBe('#a1b2c3');
    expect(inputByClass(programFields, 'dock-color-hex').value).toBe('#123456');
    expect(local.update).not.toHaveBeenCalled();
    expect(program.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ fill: '#a1b2c3' }, {}),
    );
    expect(program.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('preserves exact RGBA opacity through picker and six-digit hex edits, then updates its alpha byte', async () => {
    const { local, program, preview } = await mountFieldDecks({
      tint: { title: 'Highlight', type: 'string', gddType: 'color-rrggbbaa', default: '#11223380' },
    });
    const swatch = inputByClass(preview, 'dock-color-swatch');
    const hex = inputByClass(preview, 'dock-color-hex');
    const opacity = inputByClass(preview, 'dock-color-alpha');
    expect(swatch.value).toBe('#112233');
    expect(hex.value).toBe('#11223380');
    expect(Math.abs(Number(opacity.value) - (128 / 255) * 100)).toBeLessThan(0.1);
    expect(Number(opacity.min)).toBe(0);
    expect(Number(opacity.max)).toBe(100);
    expect(opacity.step).toBe('any');
    swatch.value = '#abcdef';
    swatch.emit('input');
    expect(hex.value).toBe('#abcdef80');
    hex.value = '#102030';
    hex.emit('change');
    expect(hex.value).toBe('#10203080');
    expect(swatch.value).toBe('#102030');
    opacity.value = '25';
    opacity.emit('input');
    expect(opacity.value).toBe('25');
    expect(hex.value).toBe('#10203040');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ tint: '#10203040' }, {}),
    );
    expect(program.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('does not stage invalid color or opacity drafts and keeps valid staged color through refresh', async () => {
    const { local, preview } = await mountFieldDecks({
      tint: { title: 'Tint', type: 'string', gddType: 'color-rrggbbaa', default: '#11223380' },
    });
    const hex = inputByClass(preview, 'dock-color-hex');
    const swatch = inputByClass(preview, 'dock-color-swatch');
    const opacity = inputByClass(preview, 'dock-color-alpha');
    hex.value = '#bad-hex';
    hex.emit('input');
    expect(hex.value).toBe('#bad-hex');
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    expect(swatch.value).toBe('#112233');
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    hex.value = '#aabbcc88';
    hex.emit('change');
    opacity.value = '101';
    opacity.emit('input');
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    opacity.value = '50';
    opacity.emit('input');
    expect(opacity.value).toBe('50');
    expect(hex.value).toBe('#aabbcc80');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(hex.value).toBe('#aabbcc80');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ tint: '#aabbcc80' }, {}),
    );
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('pairs a bounded fractional number with a zero-aligned slider and preserves precise values', async () => {
    const { local, program, preview } = await mountFieldDecks({
      amount: {
        title: 'Amount',
        type: 'number',
        minimum: 0.1,
        maximum: 1.1,
        multipleOf: 0.2,
        default: 0.4,
      },
    });
    const slider = inputByClass(preview, 'dock-number-slider');
    const precise = inputByClass(preview, 'dock-number-value');
    expect(slider.type).toBe('range');
    expect(Number(slider.min)).toBeCloseTo(0.2);
    expect(Number(slider.max)).toBeCloseTo(1);
    expect(Number(slider.step)).toBeCloseTo(0.2);
    expect(precise.name).toBe('amount');
    expect(precise.getAttribute('aria-label')).toBe('Amount');
    expect(slider.getAttribute('aria-label')).toBe('Amount slider');
    slider.value = '0.8';
    slider.emit('input');
    expect(Number(precise.value)).toBeCloseTo(0.8);
    expect(local.update).not.toHaveBeenCalled();
    expect(program.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    precise.value = '0.3'; // HTML step's min-based origin must not override JSON multipleOf.
    precise.emit('input');
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    precise.value = '0.6';
    precise.emit('input');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ amount: 0.6 }, {}),
    );
  });

  it('checks integer and multipleOf separately with min not aligned to zero', async () => {
    const { local, preview, programFields } = await mountFieldDecks({
      count: {
        title: 'Count',
        type: 'integer',
        minimum: 3,
        maximum: 11,
        multipleOf: 2,
        default: 4,
      },
    });
    const slider = inputByClass(preview, 'dock-number-slider');
    const precise = inputByClass(preview, 'dock-number-value');
    expect(Number(slider.min)).toBe(4);
    expect(Number(slider.max)).toBe(10);
    expect(Number(slider.step)).toBe(2);
    for (const invalid of ['5', '4.5', '2', '12']) {
      precise.value = invalid;
      precise.emit('input');
      transportButton('preview', 'Preview data').click();
      expect(local.update).not.toHaveBeenCalled();
    }
    precise.value = '8';
    precise.emit('input');
    expect(Number(slider.value)).toBe(8);
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() => expect(local.update).toHaveBeenCalledExactlyOnceWith({ count: 8 }, {}));
    const programNumber = inputByClass(programFields, 'dock-number-value');
    programNumber.value = '5';
    programNumber.emit('input');
    transportButton('program', 'Update data').click();
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('keeps unbounded fields as number boxes and omits untouched optional colors and numbers', async () => {
    const { local, preview } = await mountFieldDecks({
      optional: { title: 'Optional amount', type: 'number' },
      optionalColor: { title: 'Optional color', type: 'string', gddType: 'color-rrggbbaa' },
    });
    const precise = preview.querySelectorAll('input').find((input) => input.name === 'optional')!;
    const hex = inputByClass(preview, 'dock-color-hex');
    expect(precise.type).toBe('number');
    expect(precise.value).toBe('');
    expect(hex.value).toBe('');
    expect(inputByClass(preview, 'dock-color-alpha').disabled).toBe(true);
    expect(preview.querySelectorAll('input').filter((input) => input.type === 'range')).toEqual([]);
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    // Native number inputs expose an empty value for an incomplete '-' draft, but it is not unset.
    precise.badInput = true;
    precise.value = '';
    precise.emit('input');
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    expect(precise.getAttribute('aria-invalid')).toBe('true');
    precise.badInput = false;
    precise.value = '-123.456';
    precise.emit('input');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ optional: -123.456 }, {}),
    );
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('leaves an optional bounded value unset until the operator moves its slider', async () => {
    const { local, preview, programFields } = await mountFieldDecks({
      optional: {
        title: 'Optional gain',
        type: 'number',
        minimum: -1,
        maximum: 1,
        multipleOf: 0.1,
      },
    });
    const precise = inputByClass(preview, 'dock-number-value');
    const slider = inputByClass(preview, 'dock-number-slider');
    expect(precise.value).toBe('');
    transportButton('preview', 'Preview data').click();
    expect(local.update).not.toHaveBeenCalled();
    slider.value = '0.5';
    slider.emit('input');
    expect(Number(precise.value)).toBe(0.5);
    expect(inputByClass(programFields, 'dock-number-value').value).toBe('');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ optional: 0.5 }, {}),
    );
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('sends exact Program color and numeric drafts only after explicit Update and awaits the authoritative echo', async () => {
    const { program, local, programFields } = await mountFieldDecks({
      tint: { title: 'Tint', type: 'string', gddType: 'color-rrggbbaa', default: '#11223380' },
      count: {
        title: 'Count',
        type: 'integer',
        minimum: 0,
        maximum: 10,
        multipleOf: 1,
        default: 1,
      },
      optional: { title: 'Optional', type: 'number' },
    });
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 2 }) });
    const hex = inputByClass(programFields, 'dock-color-hex');
    const count = inputByClass(programFields, 'dock-number-value');
    hex.value = '#AABBCCDD';
    hex.emit('input');
    count.value = '4';
    count.emit('input');
    expect(fetchState).not.toHaveBeenCalled();
    expect(program.update).not.toHaveBeenCalled();
    expect(local.update).not.toHaveBeenCalled();
    transportButton('program', 'Update data').click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    const sent = JSON.parse(fetchState.mock.calls[0]![1].body);
    expect(fetchState.mock.calls[0]![0]).toBe('./command');
    expect(sent).toMatchObject({
      publicationId: 'native-set',
      expectedRevision: 1,
      command: { kind: 'update', data: { tint: '#aabbccdd', count: 4 } },
    });
    expect(sent.command.data).not.toHaveProperty('optional');
    expect(program.update).not.toHaveBeenCalled();
    source.emit('command', { publicationId: 'native-set', revision: 2, command: sent.command });
    await vi.waitFor(() =>
      expect(program.update).toHaveBeenCalledExactlyOnceWith({ tint: '#aabbccdd', count: 4 }, {}),
    );
    expect(local.update).not.toHaveBeenCalled();
  });

  it.each([{ minimum: 0 }, { maximum: 100 }])(
    'does not invent a slider range for one-sided bounds %j',
    async (bounds) => {
      const { preview } = await mountFieldDecks({
        value: { title: 'One-sided', type: 'number', ...bounds, default: 10 },
      });
      expect(preview.querySelectorAll('input').some((input) => input.type === 'range')).toBe(false);
      expect(preview.querySelectorAll('input').find((input) => input.name === 'value')?.type).toBe(
        'number',
      );
    },
  );

  it('replays current slot feeds and ignores stale states without blocking later updates', async () => {
    const player = {
      ...testPlayer(),
      element: {
        getPlayoutSnapshot: () => ({ slots: { headline: { current: { stateId: 'standard' } } } }),
      },
    };
    mountGraphic.mockResolvedValueOnce(player);
    const feed = (sequence: number, stateId: string, headline: string) => ({
      publicationId: 'current',
      sequence,
      target: { kind: 'slot', slotId: 'headline', stateId },
      data: { headline },
    });

    await import('./shared-playout.js');
    source.emit(
      'snapshot',
      snapshot('current', [seed], false, {
        feeds: [feed(1, 'stale', 'Old'), feed(2, 'standard', 'Snapshot')],
      }),
    );
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(player.action).toHaveBeenCalledExactlyOnceWith(
      'transition.patch',
      { slotId: 'headline', stateId: 'standard', data: { headline: 'Snapshot' } },
      { skipAnimation: true },
    );

    source.emit('feed', feed(2, 'standard', 'Duplicate'));
    source.emit('feed', feed(3, 'stale', 'Stale'));
    source.emit('feed', feed(4, 'standard', 'Live'));
    await vi.waitFor(() => expect(player.action).toHaveBeenCalledTimes(2));
    expect(player.action).toHaveBeenLastCalledWith(
      'transition.patch',
      { slotId: 'headline', stateId: 'standard', data: { headline: 'Live' } },
      {},
    );
    expect(node('#layout').dataset.revision).toBe('1');
    expect(node('#error').hidden).toBe(true);
  });

  function restoreSingleWorkflow(savedMonitor: string | null = null) {
    storage.getItem.mockImplementation((key: string) => {
      if (key === 'ograf-dock-workflow') return 'single';
      if (key === 'ograf-dock-monitor') return savedMonitor;
      return null;
    });
  }

  it.each([null, 'program', 'preview', 'not-a-monitor'])(
    'restores Single with local Preview and ignores the retired monitor preference %s',
    async (savedMonitor) => {
      restoreSingleWorkflow(savedMonitor);
      const { program, local } = await mountFieldDecks({ title: { type: 'string' } });
      expect(storage.getItem).toHaveBeenCalledWith('ograf-dock-workflow');
      expect(storage.getItem).not.toHaveBeenCalledWith('ograf-dock-monitor');
      expect(node('#dock-workflow').value).toBe('single');
      expect(node('#layout').dataset.dockWorkflow).toBe('single');
      expect(node('#layout').dataset.dockMonitor).toBeUndefined();
      expect(node('#layout').dataset.preview).toBe('');
      expect(node('#preview-state').textContent).toBe('Empty');
      expect(transportButton('preview', 'Take In ▶').disabled).toBe(false);
      expect(transportButton('program', 'Next ⏭').disabled).toBe(false);
      expect(storage.setItem).not.toHaveBeenCalled();

      node('#dock-workflow').value = 'dual';
      node('#dock-workflow').emit('change');
      expect(storage.setItem).toHaveBeenCalledExactlyOnceWith('ograf-dock-workflow', 'dual');
      expect(node('#layout').dataset.dockWorkflow).toBe('dual');
      expect(mountGraphic).toHaveBeenCalledTimes(2);
      expect(program.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
      expect(program.stop).not.toHaveBeenCalled();
      expect(local.play).not.toHaveBeenCalled();
      expect(local.stop).not.toHaveBeenCalled();
      expect(fetchState).not.toHaveBeenCalled();
    },
  );

  it('keeps rehearsal, both decks and their drafts intact across Single and Dual changes', async () => {
    const { program, local, preview, programFields } = await mountFieldDecks({
      title: { title: 'Title', type: 'string', default: 'Original' },
    });
    transportButton('preview', 'Take In ▶').click();
    await vi.waitFor(() => expect(node('#preview-state').textContent).toContain('Step 1'));
    const previewInput = preview.querySelectorAll('input')[0]!;
    const programInput = programFields.querySelectorAll('input')[0]!;
    previewInput.value = 'Preview draft';
    previewInput.emit('input');
    programInput.value = 'Program draft';
    programInput.emit('input');
    const previewState = node('#preview-state').textContent;
    const programState = node('#program-state').textContent;

    for (const mode of ['single', 'dual', 'single', 'dual']) {
      node('#dock-workflow').value = mode;
      node('#dock-workflow').emit('change');
      expect(node('#layout').dataset.dockWorkflow).toBe(mode);
      expect(transportButton('preview', 'Next ⏭').disabled).toBe(false);
      expect(transportButton('program', 'Next ⏭').disabled).toBe(false);
      expect(nativeDeck('program')).toBe(programFields);
      expect(nativeDeck('preview')).toBe(preview);
      expect(nativeDeck('program').querySelectorAll('input')[0]).toBe(programInput);
      expect(nativeDeck('preview').querySelectorAll('input')[0]).toBe(previewInput);
      expect(programInput.value).toBe('Program draft');
      expect(previewInput.value).toBe('Preview draft');
      expect(node('#preview-state').textContent).toBe(previewState);
      expect(node('#program-state').textContent).toBe(programState);
      expect(node('#layout').dataset.revision).toBe('1');
    }
    expect(storage.setItem.mock.calls).toEqual([
      ['ograf-dock-workflow', 'single'],
      ['ograf-dock-workflow', 'dual'],
      ['ograf-dock-workflow', 'single'],
      ['ograf-dock-workflow', 'dual'],
    ]);
    expect(program.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
    expect(local.play).toHaveBeenCalledExactlyOnceWith({ delta: 1 });
    expect(program.stop).not.toHaveBeenCalled();
    expect(local.stop).not.toHaveBeenCalled();
    expect(program.update).not.toHaveBeenCalled();
    expect(local.update).not.toHaveBeenCalled();
    expect(program.dispose).not.toHaveBeenCalled();
    expect(local.dispose).not.toHaveBeenCalled();
    expect(mountGraphic).toHaveBeenCalledTimes(2);
    expect(fetchState).not.toHaveBeenCalled();
  });

  it.each(['invalid preference', 'storage unavailable'])(
    'defaults to Dual when %s and keeps mode switching usable',
    async (scenario) => {
      dom.documentElement.dataset.dock = '';
      if (scenario === 'invalid preference') storage.getItem.mockReturnValue('not-a-workflow');
      else {
        storage.getItem.mockImplementation(() => {
          throw new Error('Storage denied');
        });
        storage.setItem.mockImplementation(() => {
          throw new Error('Storage denied');
        });
      }
      const { program, local } = await mountFieldDecks({ title: { type: 'string' } });
      expect(node('#layout').dataset.dockWorkflow).toBe('dual');
      expect(node('#dock-workflow').value).toBe('dual');
      node('#dock-workflow').value = 'single';
      expect(() => node('#dock-workflow').emit('change')).not.toThrow();
      expect(node('#layout').dataset.dockWorkflow).toBe('single');
      expect(transportButton('preview', 'Take In ▶').disabled).toBe(false);
      expect(program.play).toHaveBeenCalledOnce();
      expect(local.play).not.toHaveBeenCalled();
      expect(local.stop).not.toHaveBeenCalled();
      expect(program.stop).not.toHaveBeenCalled();
      expect(node('#error').hidden).toBe(true);
      expect(fetchState).not.toHaveBeenCalled();
    },
  );

  function switchView(value: 'single' | 'dual') {
    node('#dock-workflow').value = value;
    node('#dock-workflow').emit('change');
  }

  async function mountStandalone(fields: Record<string, unknown> = {}) {
    dom.documentElement.dataset.dock = '';
    restoreSingleWorkflow();
    const program = nativePlayer('title');
    const local = nativePlayer('title');
    Object.assign(program.manifest.schema.properties, fields);
    mountGraphic.mockResolvedValueOnce(program).mockResolvedValueOnce(local);
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('single', [seed], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    const take = transportButton('program', 'Take to Program');
    expect(take.disabled).toBe(true);
    transportButton('preview', 'Take In ▶').click();
    await vi.waitFor(() => expect(node('#preview-state').textContent).toBe('Step 1 of 3'));
    expect(take.disabled).toBe(true);
    return { program, local, take, title: node('#operator-fields').querySelectorAll('input')[0]! };
  }

  it.each([
    { step: 0, edit: true, command: { kind: 'update', data: { titleText: 'Draft' } } },
    { step: 1, edit: false, command: { kind: 'play', goto: 1 } },
    { step: 1, edit: true, command: { kind: 'take', goto: 1, data: { titleText: 'Draft' } } },
  ])(
    'takes a standalone Preview to Program once (step $step, edited $edit)',
    async ({ step, edit, command }) => {
      // A live feed must be left alone when sending a title override.
      const { program, local, take, title } = await mountStandalone({
        score: { type: 'string', default: 'Live' },
      });
      if (step) {
        local.play.mockResolvedValueOnce({ currentStep: step });
        transportButton('preview', 'Next ⏭').click();
        await vi.waitFor(() => expect(node('#preview-state').textContent).toBe('Step 2 of 3'));
      }
      if (edit) {
        title.value = 'Draft';
        title.emit('input');
        expect(take.disabled).toBe(false);
        transportButton('preview', 'Preview data').click();
        await vi.waitFor(() => expect(take.disabled).toBe(false));
        expect(local.update).toHaveBeenCalledExactlyOnceWith(
          { titleText: 'Draft', score: 'Live' },
          {},
        );
      }
      switchView('dual');
      expect(node('#dock-transport').contains(take)).toBe(false);
      switchView('single');
      expect(transportButton('program', 'Take to Program')).toBe(take);
      expect(take.disabled).toBe(false);
      expect(program.play).toHaveBeenCalledExactlyOnceWith({ delta: 1, skipAnimation: true });
      expect(program.update).not.toHaveBeenCalled();
      expect(fetchState).not.toHaveBeenCalled();

      fetchState.mockResolvedValue({
        ok: true,
        json: () => ({ revision: command.kind === 'take' ? 3 : 2 }),
      });
      take.click();
      expect(take.disabled).toBe(true);
      take.click();
      expect(fetchState).toHaveBeenCalledOnce();
      const [path, request] = fetchState.mock.calls[0]!;
      expect(path).toBe('./command');
      const body = JSON.parse(request.body);
      expect(body).toMatchObject({ publicationId: 'single', expectedRevision: 1 });
      expect(body.command).toEqual(command);
    },
  );

  it('keeps open ticker items intact when previewing a title edit and still filters closed items', async () => {
    const items = [{ id: 'globe', element: { src: 'assets/icon.png', type: 'image' } }];
    const feed = { type: 'array', items: { type: 'object', properties: {} }, default: items };
    const { local, title } = await mountStandalone({
      ticker: feed,
      closed: { ...feed, items: { ...feed.items, additionalProperties: false } },
    });
    title.value = 'New title';
    title.emit('input');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith(
        { titleText: 'New title', ticker: items, closed: [{}] },
        {},
      ),
    );
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('keeps standalone Take disabled while Preview is busy or Program is reconnecting', async () => {
    const { local, title, take } = await mountStandalone();
    source.emit('error', {});
    title.value = 'Local draft';
    title.emit('input');
    expect(take.disabled).toBe(true);
    take.click();
    source.emit('snapshot', snapshot('single', [seed], true));
    await vi.waitFor(() => expect(take.disabled).toBe(false));
    expect(title.value).toBe('Local draft');

    const pending = Promise.withResolvers<{ currentStep: number }>();
    local.play.mockReturnValueOnce(pending.promise);
    transportButton('preview', 'Next ⏭').click();
    expect(take.disabled).toBe(true);
    take.click();
    pending.resolve({ currentStep: 1 });
    await vi.waitFor(() => expect(take.disabled).toBe(false));
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('moves native action buttons with their own drafts when switching Dock views', async () => {
    dom.documentElement.dataset.dock = '';
    restoreSingleWorkflow();
    const program = nativePlayer('red');
    const local = nativePlayer('blue');
    program.manifest.customActions[0]!.schema.properties = { redNote: { type: 'string' } };
    local.manifest.customActions[0]!.schema.properties = { blueNote: { type: 'string' } };
    mountGraphic
      .mockResolvedValueOnce(program)
      .mockResolvedValueOnce(nativePlayer('red'))
      .mockResolvedValueOnce(local);
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));

    const rehearse = transportButton('preview', 'Preview action');
    const run = transportButton('program', 'Run action');
    for (const deck of ['preview', 'program']) {
      const input = nativeDeck(deck).querySelectorAll('input')[1]!;
      input.value = deck;
      input.emit('input');
    }
    for (const mode of ['dual', 'single', 'dual', 'single'] as const) {
      switchView(mode);
      if (mode === 'dual') {
        expect(nativeDeck('preview').querySelectorAll('button')).toEqual([rehearse]);
        expect(nativeDeck('program').querySelectorAll('button')).toEqual([run]);
      } else {
        expect(node('#operator-fields').querySelectorAll('button')).toEqual([]);
        expect(transportButton('preview', 'Preview action')).toBe(rehearse);
        expect(transportButton('program', 'Run action')).toBe(run);
      }
    }
    rehearse.click();
    await vi.waitFor(() => expect(rehearse.disabled).toBe(false));
    expect(local.action).toHaveBeenCalledExactlyOnceWith('blue-only', { blueNote: 'preview' }, {});
    expect(program.action).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 2 }) });
    run.click();
    expect(fetchState).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchState.mock.calls[0]![1].body).command).toEqual({
      kind: 'action',
      actionId: 'red-only',
      payload: { redNote: 'program' },
    });
  });

  it('applies Single Preview edits locally and only sends Program edits on explicit Update', async () => {
    restoreSingleWorkflow();
    const { program, local, preview, programFields } = await mountFieldDecks({
      title: { title: 'Title', type: 'string', default: 'Original' },
    });
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 2 }) });
    const previewInput = preview.querySelectorAll('input')[0]!;
    const programInput = programFields.querySelectorAll('input')[0]!;
    previewInput.value = 'Local only';
    previewInput.emit('input');
    programInput.value = 'On air';
    programInput.emit('input');
    transportButton('preview', 'Preview data').click();
    await vi.waitFor(() =>
      expect(local.update).toHaveBeenCalledExactlyOnceWith({ title: 'Local only' }, {}),
    );
    expect(programInput.value).toBe('On air');
    expect(program.update).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();

    transportButton('program', 'Update data').click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(fetchState.mock.calls[0]![0]).toBe('./command');
    const sent = JSON.parse(fetchState.mock.calls[0]![1].body);
    expect(sent).toMatchObject({
      publicationId: 'native-set',
      expectedRevision: 1,
      command: { kind: 'update', data: { title: 'On air' } },
    });
    expect(program.update).not.toHaveBeenCalled();
    source.emit('command', { publicationId: 'native-set', revision: 2, command: sent.command });
    await vi.waitFor(() =>
      expect(program.update).toHaveBeenCalledExactlyOnceWith({ title: 'On air' }, {}),
    );
    expect(local.update).toHaveBeenCalledOnce();
    expect(previewInput.value).toBe('Local only');
  });

  it('can take the initially selected plain template after rehearsing with the local controls', async () => {
    restoreSingleWorkflow();
    const { local, program } = await mountFieldDecks({ title: { type: 'string' } });
    expect(nativeTake().disabled).toBe(true);
    transportButton('preview', 'Take In ▶').click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    expect(local.play).toHaveBeenCalledOnce();
    expect(program.play).toHaveBeenCalledOnce();
    expect(fetchState).not.toHaveBeenCalled();
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 2 }) });
    nativeTake().click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(fetchState.mock.calls[0]![0]).toBe('./take-template');
    expect(JSON.parse(fetchState.mock.calls[0]![1].body)).toMatchObject({ templateId: 'red' });
  });

  it('rehearses a native Single-mode selection locally and only changes Program on explicit Take', async () => {
    dom.documentElement.dataset.dock = '';
    restoreSingleWorkflow('program');
    const program = nativePlayer('red');
    const originalPreview = nativePlayer('red');
    const selected = nativePlayer('blue');
    mountGraphic
      .mockResolvedValueOnce(program)
      .mockResolvedValueOnce(originalPreview)
      .mockResolvedValueOnce(selected);
    fetchState.mockResolvedValue({
      ok: true,
      json: () => ({ publicationId: 'native-set', revision: 2 }),
    });
    await import('./shared-playout.js');
    source.emit('snapshot', nativeSnapshot());
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
    expect(nativeTake().disabled).toBe(true);
    node('#dock-template-list').querySelectorAll('button')[1]!.click();
    await vi.waitFor(() => expect(nativeTake().disabled).toBe(false));
    const cards = node('#dock-template-list').querySelectorAll('button');
    expect(selected.play).toHaveBeenCalledExactlyOnceWith({ delta: 1 });
    expect(selected.stop).not.toHaveBeenCalled();
    expect(program.stop).not.toHaveBeenCalled();
    expect(program.play).toHaveBeenCalledTimes(1);
    expect(cards[1]!.dataset.selected).toBe('true');
    expect(cards[1]!.dataset.preview).toBe('true');
    expect(cards[0]!.dataset.program).toBe('true');
    expect(fetchState).not.toHaveBeenCalled();
    for (const mode of ['dual', 'single']) {
      node('#dock-workflow').value = mode;
      node('#dock-workflow').emit('change');
      expect(cards[1]!.dataset.preview).toBe('true');
      expect(cards[0]!.dataset.program).toBe('true');
      expect(nativeTake().disabled).toBe(false);
      expect(selected.play).toHaveBeenCalledOnce();
      expect(selected.stop).not.toHaveBeenCalled();
      expect(program.stop).not.toHaveBeenCalled();
      expect(fetchState).not.toHaveBeenCalled();
    }
    nativeTake().click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(fetchState.mock.calls[0]![0]).toBe('./take-template');
    expect(JSON.parse(fetchState.mock.calls[0]![1].body)).toMatchObject({
      publicationId: 'native-set',
      expectedRevision: 1,
      templateId: 'blue',
    });
    expect(program.stop).not.toHaveBeenCalled();
    expect(program.dispose).not.toHaveBeenCalled();
  });

  it('finishes an in-flight Preview Play across a switch to Single without stopping or replaying it', async () => {
    const { program, local } = await mountFieldDecks({
      title: { type: 'string', default: 'Title' },
    });
    const playing = Promise.withResolvers<{ currentStep: number }>();
    local.play.mockReturnValueOnce(playing.promise);
    transportButton('preview', 'Take In ▶').click();
    await vi.waitFor(() => expect(local.play).toHaveBeenCalledOnce());
    node('#dock-workflow').value = 'single';
    node('#dock-workflow').emit('change');
    playing.resolve({ currentStep: 0 });
    await vi.waitFor(() => expect(node('#preview-state').textContent).toBe('Step 1 of 3'));
    node('#dock-workflow').value = 'dual';
    node('#dock-workflow').emit('change');
    expect(node('#preview-state').textContent).toBe('Step 1 of 3');
    expect(local.play).toHaveBeenCalledOnce();
    expect(local.stop).not.toHaveBeenCalled();
    expect(program.stop).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
  });

  it('rehearses a coordinated lane and state in Single and waits for an explicit Program Take', async () => {
    dom.documentElement.dataset.dock = '';
    restoreSingleWorkflow('program');
    const program = coordinatedPlayer();
    const local = coordinatedPlayer();
    program.slots.headline = { current: { stateId: 'standard' } };
    mountGraphic.mockResolvedValueOnce(program.copy).mockResolvedValueOnce(local.copy);
    fetchState.mockResolvedValue({ ok: true, json: () => ({ revision: 1 }) });
    await import('./shared-playout.js');
    source.emit('snapshot', snapshot('set', [], true));
    await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('0'));
    const cards = node('#dock-template-list').querySelectorAll('button');
    cards[1]!.click();
    await vi.waitFor(() => expect(cards[1]!.dataset.preview).toBe('true'));
    expect(node('#operator-fields').querySelectorAll('select')[0]!.value).toBe('headline');
    expect(node('#operator-fields').querySelectorAll('select')[1]!.value).toBe('breaking');
    expect(cards[1]!.dataset.selected).toBe('true');
    expect(cards[0]!.dataset.program).toBe('true');
    expect(local.copy.action).toHaveBeenCalledExactlyOnceWith(
      'transition.take',
      { slotId: 'headline', stateId: 'breaking' },
      {},
    );
    expect(program.copy.action).not.toHaveBeenCalled();
    expect(fetchState).not.toHaveBeenCalled();
    const previewUpdate = transportButton('preview', 'Update');
    const programUpdate = transportButton('program', 'Update on air');
    expect(previewUpdate.disabled).toBe(false);
    expect(programUpdate.disabled).toBe(true);
    expect(transportButton('program', 'Take Out').disabled).toBe(false);
    expect(previewUpdate.parent!.querySelectorAll('span')[0]!.textContent).toContain('breaking');
    expect(programUpdate.parent!.querySelectorAll('span')[0]!.textContent).toContain('standard');
    transportButton('program', 'Take to Program').click();
    await vi.waitFor(() => expect(fetchState).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchState.mock.calls[0]![1].body).command).toEqual({
      kind: 'action',
      actionId: 'transition.take',
      payload: { slotId: 'headline', stateId: 'breaking' },
    });
    expect(local.copy.action).toHaveBeenCalledOnce();
    expect(program.copy.action).not.toHaveBeenCalled();
  });

  it.each(['viewer', 'output'])(
    'does not install the dock workflow listener in the %s page',
    async (role) => {
      if (role === 'output') dom.documentElement.dataset.output = '';
      storage.getItem.mockReturnValue('single');
      const program = testPlayer();
      mountGraphic.mockResolvedValueOnce(program);
      await import('./shared-playout.js');
      source.emit('snapshot', snapshot('current'));
      await vi.waitFor(() => expect(node('#layout').dataset.revision).toBe('1'));
      const before = node('#layout').dataset.dockWorkflow;
      node('#dock-workflow').value = 'single';
      node('#dock-workflow').emit('change');
      node('#dock-templates-position').value = 'right';
      node('#dock-templates-position').emit('change');
      expect(node('#layout').dataset.templatesPosition).toBeUndefined();
      expect(node('#layout').dataset.dockWorkflow).toBe(before);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(program.stop).not.toHaveBeenCalled();
      expect(mountGraphic).toHaveBeenCalledOnce();
      expect(fetchState).not.toHaveBeenCalled();
    },
  );
});
