import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createComposition,
  createProject,
  createFieldDefinition,
  createImageLayer,
  createImageSequenceElement,
  createLayerOfKind,
  createLayerKeyframe,
  createLayerLoopClip,
  createLayerPropertyKeyframe,
  createLayerVisualRule,
  createShaderPaint,
  defaultTransformForRole,
  getElementShaderPaint,
  applyShaderAnimationValues,
  sampleShaderAnimationValues,
  createTextElement,
  createDefaultTransform,
  createLayerModifier,
  type Asset,
  type FieldValue,
} from '@ograf-editor/scene-model';
import { compileDescriptor } from '@ograf-editor/codegen';

const runtime = vi.hoisted(() => {
  vi.stubGlobal('HTMLElement', class {});
  return {
    paint: vi.fn(),
    time: vi.fn(),
    ready: vi.fn(async () => {}),
    deterministic: vi.fn(),
    pattern: vi.fn(),
    presentation: vi.fn(),
    placeText: vi.fn<typeof import('@ograf-editor/ograf-runtime').applyCompiledTextPaths>(),
  };
});
vi.mock('@ograf-editor/ograf-runtime/src/textPathRendering', async (original) => ({
  ...(await original<typeof import('@ograf-editor/ograf-runtime/src/textPathRendering')>()),
  applyCompiledTextPaths: runtime.placeText,
}));
vi.mock('@ograf-editor/ograf-runtime', async (original) => ({
  ...(await original<typeof import('@ograf-editor/ograf-runtime')>()),
  renderElementContent: vi.fn(),
  disposeElementContent: vi.fn(),
  applyAnimatedPaint: runtime.paint,
  renderAnimatedElementAtTime: runtime.time,
  waitForElementContentReady: runtime.ready,
  setLottieDeterministicRendering: runtime.deterministic,
  renderPatternAtElapsed: runtime.pattern,
  applyCompiledLayerVisualState: runtime.presentation,
}));
afterAll(() => vi.unstubAllGlobals());
import {
  sampleCompiledLayerVisualState,
  compiledLoopElapsedFrames,
  expandRuntimeCollections,
} from '@ograf-editor/ograf-runtime';
import {
  mountCompositionFrames,
  renderCaptureElementFrame,
  resolveCaptureElement,
  settleCaptureContent,
  resolveCaptureFrameLayout,
  compileTextMeasurement,
} from './agentCapture';
import { captureAgentPng, inferResolvedFamily, rasterize } from './agentCapture';
import { acquireProjectFonts } from './projectFonts';
import * as liveCapture from './liveElementCapture';
const capture = vi.hoisted(() => ({
  draw: vi.fn(),
  drawer: vi.fn(),
  obstacle: vi.fn<() => string | null>(() => null),
  declared: [] as string[],
  usedFontFaceCss: vi.fn(),
  viewport: vi.fn(),
}));
vi.mock('./viewportCapture', () => ({ captureViewportCanvas: capture.viewport }));
vi.mock('./selfStyledCapture', () => ({
  selfStyledCapture: capture.drawer,
  selfStyledCaptureObstacle: capture.obstacle,
}));
vi.mock('@ograf-editor/ograf-runtime/src/fontEmbedding', () => ({
  declareFontFaces: (_target: Document, _key: string, css: string) => {
    capture.declared.push(css);
    return () => void capture.declared.splice(capture.declared.indexOf(css), 1);
  },
  usedFontFaceCss: capture.usedFontFaceCss,
}));

describe('static authoring capture Functions boundary', () => {
  it('resolves static capture bindings from authored defaults without executing Functions or changing export metadata', () => {
    const field = createFieldDefinition('number', {
      key: 'score',
      defaultValue: 42,
      exposeToOgraf: false,
    });
    const label = createLayerOfKind('text');
    label.bindings = [{ fieldId: field.id, targetProperty: 'content' }];
    const composition = createComposition({
      layers: [label],
      dataFields: [field],
      functions: [
        {
          type: 'javascript',
          version: 1,
          id: 'logic',
          name: 'Logic',
          enabled: true,
          source: '(()=>{ throw new Error("Authoring capture must not execute this source"); })()',
          inputs: { score: field.id },
          outputs: { score: field.id },
          actions: [],
          initialState: { started: false },
        },
      ],
    });
    const before = structuredClone(composition);
    const exported = compileDescriptor(composition);
    const defaults = Object.fromEntries(
      composition.dataFields.map((field) => [field.key, field.defaultValue]),
    );
    const rendered = resolveCaptureElement(exported.layers[0]!, defaults, composition);
    expect(rendered).toMatchObject({ type: 'text', content: '42' });
    expect(exported.functions).toHaveLength(1);
    expect(exported.dataDefaults?.score).toBe(42);
    expect(composition).toEqual(before);
    expect(compileDescriptor(composition).functions).toEqual(exported.functions);
  });
});

describe('text measurement source-to-runtime identity', () => {
  it('resolves collection prototype text to its first clone with bound geometry and remapped clipping', () => {
    const parent = createLayerOfKind('rectangle'),
      label = createLayerOfKind('text');
    parent.groupId = 'brick';
    label.groupId = 'brick';
    parent.clipChildren = true;
    label.parentId = parent.id;
    parent.keyframes = [
      createLayerKeyframe(0, createDefaultTransform({ x: 100, width: 200, height: 40 })),
    ];
    label.keyframes = [
      createLayerKeyframe(0, createDefaultTransform({ x: 100, width: 180, height: 30 })),
    ];
    const rows = createFieldDefinition('array', {
      key: 'bricks',
      constraints: { maxItems: 72 },
      items: createFieldDefinition('object', {
        properties: [
          createFieldDefinition('number', { key: 'width' }),
          createFieldDefinition('text', { key: 'armor' }),
        ],
      }),
      defaultValue: [{ width: 90, armor: '2' }],
    });
    label.bindings = [
      { fieldId: rows.id, targetProperty: 'content', sourcePath: ['armor'] },
      { fieldId: rows.id, targetProperty: 'layer.width', sourcePath: ['width'] },
    ];
    const composition = createComposition({
      layers: [parent, label],
      dataFields: [rows],
      runtimeCollections: [
        {
          id: 'bricks',
          name: 'Bricks',
          fieldId: rows.id,
          prototypeLayerIds: [parent.id, label.id],
          offsetPerItem: { x: 0, y: 40 },
          capacity: 72,
          overflow: 'truncate',
        },
      ],
    });
    const before = structuredClone(composition);
    const { descriptor, layer } = compileTextMeasurement(composition, label.id);
    expect(layer.id).not.toBe(label.id);
    expect(layer.collectionItem).toMatchObject({ prototypeLayerId: label.id, slot: 0 });
    expect(descriptor.layers.some((candidate) => candidate.id === layer.clipParentId)).toBe(true);
    const data = { bricks: rows.defaultValue };
    expect(resolveCaptureElement(layer, data, composition)).toMatchObject({
      type: 'text',
      content: '2',
    });
    const states = resolveCaptureFrameLayout(descriptor, 0, data);
    expect(states.get(layer.id)!.transform.width).toBe(90);
    expect(states.get(layer.clipParentId!)!.transform.width).toBe(200);
    expect(composition).toEqual(before);
  });
  it('keeps explicit guide text measurable and reports missing authored targets clearly', () => {
    const label = createLayerOfKind('text');
    label.isGuide = true;
    label.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
    const composition = createComposition({ layers: [label] });
    expect(compileTextMeasurement(composition, label.id).layer.id).toBe(label.id);
    expect(() => compileTextMeasurement(composition, 'missing')).toThrow(
      'could not be compiled for measurement',
    );
  });
});

describe('capture frame geometry', () => {
  const pose = (
    layer: ReturnType<typeof createLayerOfKind>,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => {
    layer.keyframes = [createLayerKeyframe(0, createDefaultTransform({ x, y, width, height }))];
    return layer;
  };

  it('settles cross-layer group offsets once and clears them when the same descriptor is sampled with new data', () => {
    const show = createFieldDefinition('boolean', { key: 'show', defaultValue: true });
    const host = pose(createLayerOfKind('rectangle'), 0, 0, 1920, 1080);
    const column = pose(createLayerOfKind('rectangle'), -384, 0, 384, 1080);
    const strip = pose(createLayerOfKind('rectangle'), 0, 1080, 1920, 216);
    const headline = pose(createLayerOfKind('text'), 440, 1110, 1424, 164);
    column.groupId = 'left';
    strip.groupId = headline.groupId = 'bottom';
    host.visualRules = [
      createLayerVisualRule({
        fieldId: show.id,
        operator: 'equals',
        value: true,
        actions: [
          {
            type: 'property',
            targetGroupId: 'left',
            targetProperty: 'layer.offsetX',
            value: 384,
            transitionFrames: 36,
          },
          {
            type: 'property',
            targetGroupId: 'bottom',
            targetProperty: 'layer.offsetY',
            value: -216,
            transitionFrames: 36,
          },
          {
            type: 'property',
            targetLayerId: headline.id,
            targetProperty: 'layer.opacity',
            value: 0.5,
          },
        ],
      }),
    ];
    const composition = createComposition({
      layers: [column, strip, headline, host],
      dataFields: [show],
    });
    const descriptor = compileDescriptor(composition);
    const before = structuredClone(descriptor);
    for (const visible of [true, true, false, true]) {
      const states = resolveCaptureFrameLayout(descriptor, 10, { show: visible });
      expect(states.get(column.id)!.transform.x).toBe(visible ? 0 : -384);
      expect(states.get(strip.id)!.transform.y).toBe(visible ? 864 : 1080);
      expect(states.get(headline.id)!.transform).toMatchObject({
        x: 440,
        y: visible ? 894 : 1110,
        opacity: visible ? 0.5 : 1,
      });
    }
    expect(descriptor).toEqual(before);
  });

  it('publishes rule-driven text content and box dimensions before measuring the target', () => {
    const field = createFieldDefinition('boolean', { key: 'wide', defaultValue: true });
    const label = pose(createLayerOfKind('text'), 0, 0, 140, 60);
    const owner = pose(createLayerOfKind('rectangle'), 0, 0, 100, 60);
    owner.visualRules = [
      createLayerVisualRule({
        fieldId: field.id,
        operator: 'equals',
        value: true,
        actions: [
          { type: 'property', targetLayerId: label.id, targetProperty: 'layer.width', value: 280 },
          { type: 'property', targetLayerId: label.id, targetProperty: 'fontSize', value: 32 },
        ],
      }),
    ];
    const composition = createComposition({ layers: [label, owner], dataFields: [field] });
    const { layer, data } = compileTextMeasurement(composition, label.id);
    expect(sampleCompiledLayerVisualState(layer, 0, undefined, data).transform.width).toBe(280);
    expect(resolveCaptureElement(layer, data, composition)).toMatchObject({
      type: 'text',
      fontSize: 32,
    });
  });

  it('arranges and justifies cards plus nested artwork before capture presentation, collapsing hidden data items', () => {
    const owner = pose(createLayerOfKind('rectangle'), 100, 200, 600, 100);
    owner.id = 'owner';
    owner.modifiers = [
      createLayerModifier('grid-arrange', { columns: 3, spreadX: 120 }),
      createLayerModifier('justify', { horizontal: 'center' }),
    ];
    const cards = [0, 1, 2].map((index) => {
      const card = pose(createLayerOfKind('rectangle'), 0, 0, 100, 50);
      card.id = `card${index}`;
      card.parentId = owner.id;
      return card;
    });
    const field = createFieldDefinition('text', { key: 'second', defaultValue: 'Visible' });
    cards[1]!.modifiers = [
      createLayerModifier('hide-empty', {
        source: { kind: 'field', fieldId: field.id, sourcePath: [] },
      }),
    ];
    const label = pose(createLayerOfKind('rectangle'), 8, 11, 40, 20);
    label.id = 'label';
    label.parentId = cards[0]!.id;
    const descriptor = compileDescriptor(
      createComposition({ layers: [owner, ...cards, label], dataFields: [field] }),
    );
    const source = structuredClone(descriptor);
    for (const second of ['Visible', '', 'Visible']) {
      const states = resolveCaptureFrameLayout(descriptor, 0, { second });
      expect(states.get('card0')!.transform.x).toBe(second ? 230 : 290);
      expect(states.get('card2')!.transform.x).toBe(second ? 470 : 410);
      expect(states.get('card1')!.isVisible).toBe(Boolean(second));
      expect(states.get('label')!.transform).toMatchObject({ x: second ? 238 : 298, y: 211 });
      renderCaptureElementFrame(
        {} as HTMLElement,
        descriptor.layers[1]!.element,
        states.get('card0')!,
        0,
      );
      expect(runtime.presentation).toHaveBeenLastCalledWith(
        expect.anything(),
        states.get('card0'),
        0,
      );
    }
    expect(descriptor).toEqual(source);
  });

  it('captures the final arranged path and rider geometry rather than their authored origin', () => {
    const owner = pose(createLayerOfKind('rectangle'), 300, 200, 500, 300);
    owner.id = 'owner';
    owner.modifiers = [createLayerModifier('grid-arrange', { columns: 1 })];
    const path = pose(createLayerOfKind('path'), 0, 0, 200, 100);
    path.id = 'path';
    path.parentId = owner.id;
    if (path.element.type !== 'path') throw Error('fixture');
    path.element = { ...path.element, d: 'M0 0 L100 100', viewBoxWidth: 100, viewBoxHeight: 100 };
    const rider = pose(createLayerOfKind('rectangle'), 0, 0, 20, 10);
    rider.id = 'rider';
    rider.motionPath = {
      sourceLayerId: path.id,
      progress: 0.45,
      orientToPath: true,
      offsetX: 17,
      offsetY: -9,
      rotationOffset: 21,
    };
    const descriptor = compileDescriptor(createComposition({ layers: [rider, path, owner] }));
    for (const frame of [12, 0, 6, 12, 0]) {
      const transform = resolveCaptureFrameLayout(descriptor, frame, {}).get('rider')!.transform;
      expect(transform.x).toBeCloseTo(397);
      expect(transform.y).toBeCloseTo(231);
      expect(transform.rotation).toBeCloseTo((Math.atan2(100, 200) * 180) / Math.PI + 21);
    }
  });

  it('keeps Max Text Width dimensions and fit consistent across fresh capture samples', () => {
    const label = pose(createLayerOfKind('text'), 100, 200, 400, 40);
    if (label.element.type !== 'text') throw Error('fixture');
    label.element.fontSize = 40;
    label.modifiers = [
      createLayerModifier('max-text-width', {
        maxWidth: 200,
        mode: 'shrink',
        minFontSize: 1,
      }),
    ];
    const descriptor = compileDescriptor(createComposition({ layers: [label] }));
    for (const frame of [12, 0, 6, 12]) {
      const state = resolveCaptureFrameLayout(descriptor, frame, {}).get(label.id)!;
      expect(state.transform).toMatchObject({ width: 200, height: 20 });
      expect(state.textFit).toMatchObject({ scaleX: 0.5, scaleY: 0.5, fontSize: 20 });
    }
    expect(label.keyframes[0]!.transform.width).toBe(400);
    expect(label.element.fontSize).toBe(40);
  });

  it('arranges active collection rows while retaining inactive row visibility state', () => {
    const owner = pose(createLayerOfKind('rectangle'), 100, 200, 400, 200);
    owner.id = 'owner';
    owner.modifiers = [createLayerModifier('grid-arrange', { columns: 1, spreadY: 60 })];
    const card = pose(createLayerOfKind('rectangle'), 0, 0, 100, 50);
    card.id = 'card';
    card.parentId = owner.id;
    const people = createFieldDefinition('array', {
      key: 'people',
      defaultValue: [],
      items: createFieldDefinition('object', {
        key: 'person',
        properties: [createFieldDefinition('text', { key: 'name' })],
      }),
    });
    const composition = createComposition({ layers: [owner, card], dataFields: [people] });
    composition.runtimeCollections = [
      {
        id: 'people',
        name: 'People',
        fieldId: people.id,
        prototypeLayerIds: [card.id],
        offsetPerItem: { x: 0, y: 0 },
        capacity: 3,
        overflow: 'truncate',
        itemKeyPath: [],
        sortPath: [],
        sortDirection: 'none',
        pageSize: 0,
        page: 0,
      },
    ];
    const descriptor = expandRuntimeCollections(compileDescriptor(composition));
    const states = resolveCaptureFrameLayout(descriptor, 0, {
      people: [{ name: 'A' }, { name: 'B' }],
    });
    expect(states.get('people::0::card')!.transform).toMatchObject({ x: 100, y: 200 });
    expect(states.get('people::1::card')!.transform).toMatchObject({ x: 100, y: 260 });
    expect(states.get('people::2::card')!.isVisible).toBe(false);
  });
});

describe('path text in PNG and WebM frame capture', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    runtime.placeText.mockReset();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it.each(['painted', 'copied'])(
    'lays out bound glyphs after mount for every %s frame',
    async (mode) => {
      let mounted = false;
      const owner = {
        fonts: { ready: Promise.resolve() },
        body: {
          appendChild: () => {
            mounted = true;
          },
        },
        createElement: () => ({
          get isConnected() {
            return mounted;
          },
          ownerDocument: owner,
          style: {},
          dataset: {},
          appendChild: vi.fn(),
          querySelector: () => null,
          querySelectorAll: () => [],
          remove: vi.fn(),
        }),
      };
      vi.stubGlobal('document', owner);
      vi.stubGlobal('window', { setTimeout: vi.fn() });
      vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0));
      vi.stubGlobal('createImageBitmap', async () => ({}));
      const observed: (number | 'draw')[] = [];
      const draw = async () => {
        observed.push('draw');
        return { width: 1, height: 1, close: vi.fn() };
      };
      capture.usedFontFaceCss.mockResolvedValue('');
      capture.drawer.mockReturnValue(draw);
      vi.spyOn(liveCapture, 'createLiveElementCapture').mockReturnValue(
        mode === 'painted'
          ? {
              host: owner.createElement() as unknown as HTMLElement,
              adopt: owner.body.appendChild,
              pictureOf: draw,
              dispose: vi.fn(),
            }
          : null,
      );

      const path = createLayerOfKind('path');
      path.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
      path.isVisible = false;
      path.animationTracks.x = [
        createLayerPropertyKeyframe(0, 20),
        createLayerPropertyKeyframe(5, 80),
      ];
      const text = createLayerOfKind('text');
      text.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
      text.textPath = { sourceLayerId: path.id, startOffset: 29, alignment: 'center' };
      const field = createFieldDefinition('text', { key: 'caption', defaultValue: 'Path title' });
      text.bindings = [{ fieldId: field.id, targetProperty: 'content' }];
      text.visualRules = [
        createLayerVisualRule({
          fieldId: field.id,
          operator: 'equals',
          value: 'Path title',
          actions: [
            { type: 'property', targetLayerId: path.id, targetProperty: 'layer.offsetX', value: 7 },
          ],
        }),
      ];
      const composition = createComposition({ layers: [text, path], dataFields: [field] });
      runtime.placeText.mockImplementation((descriptor, states, hosts, resolve) => {
        expect(hosts.get(text.id)?.isConnected).toBe(true);
        const label = descriptor.layers.find((layer) => layer.id === text.id)!;
        expect(label.textPath).toEqual(text.textPath);
        expect(resolve!(label)).toMatchObject({ type: 'text', content: 'Path title' });
        observed.push(states.get(path.id)!.transform.x);
      });

      const frames = await mountCompositionFrames(composition, 'transparent');
      try {
        await frames.pictureAt(5);
        await frames.pictureAt(0);
        // First layout settles the mount, then each requested pose must precede its draw.
        expect(observed).toEqual([27, 87, 'draw', 27, 'draw']);
      } finally {
        frames.dispose();
      }
    },
  );
});

describe('embedded capture fonts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });
  const asset: Asset = {
    id: 'project-font',
    name: 'Project Face.woff2',
    kind: 'font',
    mimeType: 'font/woff2',
    fontFamily: 'Project Face',
    fontWeight: '700',
    fontStyle: 'italic',
    dataUri: 'data:font/woff2;base64,Zm9udA==',
  };
  it('embeds project fonts used inside the running replay’s shadow tree', async () => {
    const project = createProject();
    project.compositions[0]!.assets.push(asset);
    const owner = { createElement: vi.fn(), fonts: { ready: Promise.resolve() } };
    const root = { ownerDocument: owner, style: {}, querySelector: () => null };
    owner.createElement.mockReturnValue(root);
    vi.stubGlobal('document', owner);
    vi.doMock('./agentReplayCapture', () => ({
      captureReplay: (
        _descriptor: unknown,
        _data: unknown,
        _elapsed: number,
        _root: HTMLElement,
        picture: (signal: AbortSignal) => Promise<unknown>,
      ) => picture(new AbortController().signal),
    }));
    capture.usedFontFaceCss.mockImplementation(async (_root, _inherit, source) =>
      source === 'computed' ? capture.declared.join('') : '',
    );
    capture.drawer.mockReturnValue(capture.draw);
    capture.draw.mockResolvedValue({ toDataURL: () => 'data:image/png;base64,cG5n' });
    try {
      const result = await captureAgentPng({
        project,
        target: 'composition',
        frame: 0,
        replayMs: 2000,
        maxDimension: 800,
        matte: 'transparent',
      });
      expect(result.replayMs).toBe(2000);
      expect(capture.usedFontFaceCss).toHaveBeenCalledExactlyOnceWith(root, true, 'computed');
      expect(capture.drawer).toHaveBeenCalledWith(
        root,
        expect.objectContaining({ fontEmbedCSS: expect.stringContaining('Project Face') }),
      );
      expect(capture.declared).toEqual([]);
    } finally {
      vi.doUnmock('./agentReplayCapture');
    }
  });
  it('draws a capture tree with the faces its text uses, the project faces declared while it reads them', async () => {
    const root = { ownerDocument: {}, querySelector: () => null } as unknown as HTMLElement;
    capture.usedFontFaceCss.mockImplementation(async () => capture.declared.join(''));
    capture.drawer.mockReturnValue(capture.draw);
    capture.draw.mockResolvedValue({ toDataURL: () => 'data:image/png;base64,cG5n' });

    const picture = await rasterize(root, 1920, 1080, 320, undefined, [asset]);

    expect(capture.usedFontFaceCss).toHaveBeenCalledWith(root, false);
    expect(capture.drawer).toHaveBeenCalledWith(
      root,
      expect.objectContaining({
        width: 1920,
        height: 1080,
        canvasWidth: 320,
        canvasHeight: 180,
        fontEmbedCSS:
          '@font-face{font-family:"Project Face";src:url("data:font/woff2;base64,Zm9udA==");font-weight:700;font-style:italic;}',
      }),
    );
    expect(capture.declared).toEqual([]);
    expect(picture).toEqual({ width: 320, height: 180, data: 'cG5n' });
  });
  it('gives the reason when a capture tree holds what its markup cannot draw', async () => {
    const root = { ownerDocument: {}, querySelector: () => null } as unknown as HTMLElement;
    capture.usedFontFaceCss.mockResolvedValue('');
    capture.drawer.mockReturnValue(capture.draw);
    capture.obstacle.mockReturnValueOnce('<iframe> content');

    await expect(rasterize(root, 1920, 1080, 320)).rejects.toThrow(
      'The composition cannot be pictured: it holds <iframe> content.',
    );
  });
  it('recognizes loaded project faces without a local system-font probe', async () => {
    const check = vi.fn(() => true);
    vi.stubGlobal('document', {
      fonts: Object.assign(new Set([{ family: '"Project Face"', status: 'loaded' }]), { check }),
    });
    const probe = vi.fn();
    vi.stubGlobal('FontFace', probe);
    expect(
      await inferResolvedFamily(
        createTextElement({
          fontFamily: '"Project Face", sans-serif',
          fontWeight: 700,
          fontSize: 32,
          content: 'Title',
        }),
      ),
    ).toBe('Project Face');
    expect(check).toHaveBeenCalledWith('700 32px "Project Face"', 'Title');
    expect(probe).not.toHaveBeenCalled();
  });
  it('does not trust fonts.check alone when a requested face is missing or failed', async () => {
    vi.stubGlobal('document', {
      fonts: Object.assign(new Set([{ family: 'Broken Face', status: 'error' }]), {
        check: () => true,
      }),
    });
    vi.stubGlobal(
      'FontFace',
      class {
        load() {
          return Promise.reject(new Error('Not installed'));
        }
      },
    );
    expect(
      await inferResolvedFamily(
        createTextElement({ fontFamily: 'Missing Face, Broken Face, sans-serif' }),
      ),
    ).toBe('sans-serif');
  });
  it('recognizes the loaded embedded face even when a failed sidecar makes fonts.check false', async () => {
    class EmbeddedFace {
      status = 'loaded';
      load() {
        return Promise.resolve(this);
      }
    }
    const fonts = Object.assign(new Set(), { check: vi.fn(() => false) });
    const target = { fonts, defaultView: { FontFace: EmbeddedFace } } as unknown as Document;
    vi.stubGlobal('document', target);
    const localProbe = vi.fn();
    vi.stubGlobal('FontFace', localProbe);
    const lease = acquireProjectFonts(target, [asset]);
    await lease.ready;
    try {
      expect(
        await inferResolvedFamily(createTextElement({ fontFamily: 'Project Face, serif' })),
      ).toBe('Project Face');
      expect(localProbe).not.toHaveBeenCalled();
    } finally {
      lease.dispose();
    }
  });
});

describe('editor viewport capture adapter', () => {
  const projectFont: Asset = {
    id: 'viewport-font',
    name: 'Project Face.woff2',
    kind: 'font',
    mimeType: 'font/woff2',
    fontFamily: 'Project Face',
    fontWeight: '700',
    fontStyle: 'italic',
    dataUri: 'data:font/woff2;base64,Zm9udA==',
  };
  const projectFontCss =
    '@font-face{font-family:"Project Face";src:url("data:font/woff2;base64,Zm9udA==");font-weight:700;font-style:italic;}';
  function setupViewport(width = 1440, height = 900) {
    const project = createProject();
    project.compositions[0]!.assets.push(projectFont);
    const owner = { fonts: { ready: Promise.resolve() }, getElementById: vi.fn() };
    const root = {
      ownerDocument: owner,
      querySelector: () => null,
      querySelectorAll: () => [],
    } as unknown as HTMLElement;
    owner.getElementById.mockReturnValue(root);
    vi.stubGlobal('document', owner);
    vi.stubGlobal('window', { innerWidth: width, innerHeight: height, setTimeout: () => 0 });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    return {
      project,
      root,
      owner,
      request: {
        target: 'viewport' as const,
        project,
        frame: 7,
        maxDimension: 320,
        matte: 'transparent',
      },
    };
  }
  beforeEach(() => {
    vi.clearAllMocks();
    capture.viewport.mockReset();
    capture.usedFontFaceCss.mockReset();
    runtime.ready.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('draws the existing editor root with computed fonts once and retains PNG dimensions and metadata', async () => {
    const { project, root, request } = setupViewport();
    const before = structuredClone(project);
    const editorCss =
      '@font-face{font-family:"Editor Face";src:url("data:font/woff2;base64,ZWRpdG9y")}';
    capture.usedFontFaceCss.mockImplementation(async () => editorCss + capture.declared.join(''));
    const encode = vi.fn(() => 'data:image/png;base64,dmlld3BvcnQ=');
    capture.viewport.mockResolvedValue({ toDataURL: encode });
    const result = await captureAgentPng(request);
    expect(capture.usedFontFaceCss).toHaveBeenCalledExactlyOnceWith(root, true, 'computed');
    expect(capture.viewport).toHaveBeenCalledExactlyOnceWith(
      root,
      {
        width: 1440,
        height: 900,
        canvasWidth: 320,
        canvasHeight: 200,
        fontEmbedCSS: editorCss + projectFontCss,
      },
      undefined,
    );
    expect(encode).toHaveBeenCalledExactlyOnceWith('image/png');
    expect(result).toEqual({
      mimeType: 'image/png',
      width: 320,
      height: 200,
      originalWidth: 1440,
      originalHeight: 900,
      data: 'dmlld3BvcnQ=',
      resolvedFonts: [],
    });
    expect(capture.declared).toEqual([]);
    expect(project).toEqual(before);
    expect(capture.drawer).not.toHaveBeenCalled();
  });

  it('does not upscale a viewport smaller than maxDimension', async () => {
    const { root, request } = setupViewport(200, 100);
    capture.usedFontFaceCss.mockResolvedValue('');
    capture.viewport.mockResolvedValue({ toDataURL: () => 'data:image/png;base64,c21hbGw=' });
    expect(await captureAgentPng(request)).toMatchObject({
      width: 200,
      height: 100,
      originalWidth: 200,
      originalHeight: 100,
      data: 'c21hbGw=',
    });
    expect(capture.viewport).toHaveBeenCalledWith(
      root,
      expect.objectContaining({
        width: 200,
        height: 100,
        canvasWidth: 200,
        canvasHeight: 100,
      }),
      undefined,
    );
  });

  it('does not call the adapter for an already aborted request', async () => {
    const { request } = setupViewport();
    const controller = new AbortController();
    controller.abort();
    await expect(captureAgentPng(request, controller.signal)).rejects.toBe(
      controller.signal.reason,
    );
    expect(capture.viewport).not.toHaveBeenCalled();
    expect(capture.usedFontFaceCss).not.toHaveBeenCalled();
  });

  it('releases project font declarations if computed-font embedding is aborted', async () => {
    const { request } = setupViewport();
    let resolveCss!: (css: string) => void;
    capture.usedFontFaceCss.mockReturnValue(new Promise((resolve) => (resolveCss = resolve)));
    const controller = new AbortController();
    const work = captureAgentPng(request, controller.signal);
    await vi.waitFor(() => expect(capture.usedFontFaceCss).toHaveBeenCalledOnce());
    expect(capture.declared).toEqual([projectFontCss]);
    controller.abort();
    await expect(work).rejects.toBe(controller.signal.reason);
    expect(capture.declared).toEqual([]);
    resolveCss('late font CSS');
    expect(capture.viewport).not.toHaveBeenCalled();
  });

  it('forwards cancellation to the adapter and never encodes a late returned canvas', async () => {
    const { root, request } = setupViewport();
    let resolveCanvas!: (canvas: HTMLCanvasElement) => void;
    capture.usedFontFaceCss.mockResolvedValue('');
    capture.viewport.mockReturnValue(new Promise((resolve) => (resolveCanvas = resolve)));
    const controller = new AbortController();
    const work = captureAgentPng(request, controller.signal);
    await vi.waitFor(() => expect(capture.viewport).toHaveBeenCalledOnce());
    expect(capture.viewport).toHaveBeenCalledWith(root, expect.any(Object), controller.signal);
    controller.abort();
    await expect(work).rejects.toBe(controller.signal.reason);
    const encode = vi.fn(() => 'data:image/png;base64,bGF0ZQ==');
    resolveCanvas({ toDataURL: encode } as unknown as HTMLCanvasElement);
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    expect(encode).not.toHaveBeenCalled();
    expect(capture.drawer).not.toHaveBeenCalled();
    expect(capture.declared).toEqual([]);
  });

  it('propagates adapter failures without falling back to a different drawer', async () => {
    const { request } = setupViewport();
    capture.usedFontFaceCss.mockResolvedValue('');
    const failure = new Error('The viewport contains unsupported content.');
    capture.viewport.mockRejectedValue(failure);
    await expect(captureAgentPng(request)).rejects.toBe(failure);
    expect(capture.drawer).not.toHaveBeenCalled();
    expect(capture.declared).toEqual([]);
  });
});

describe('capture image bindings', () => {
  const assets: Asset[] = [
    {
      id: 'default-image',
      name: 'Default',
      kind: 'image',
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,ZGVmYXVsdA==',
    },
    {
      id: 'bound-image',
      name: 'Bound',
      kind: 'image',
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,Ym91bmQ=',
    },
  ];
  function fixture() {
    const composition = createComposition({ assets });
    const layer = createImageLayer();
    if (layer.element.type !== 'image') throw Error('Expected image');
    layer.element.src = 'asset:default-image';
    const field = createFieldDefinition('image-url', {
      key: 'programmeImage',
      defaultValue: 'asset:bound-image',
    });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'src' }];
    composition.layers = [layer];
    composition.dataFields = [field];
    return { composition, layer: compileDescriptor(composition).layers[0]! };
  }
  it('resolves an embedded image supplied by a data binding after resolving the base element', () => {
    const { composition, layer } = fixture();
    expect(layer.element).toHaveProperty('src', assets[0]!.dataUri);
    expect(
      resolveCaptureElement(layer, { programmeImage: 'asset:bound-image' }, composition),
    ).toHaveProperty('src', assets[1]!.dataUri);
    expect(composition.dataFields[0]!.defaultValue).toBe('asset:bound-image');
    expect(composition.layers[0]!.element).toHaveProperty('src', 'asset:default-image');
  });
  it('preserves direct image URLs and reports missing embedded assets explicitly', () => {
    const { composition, layer } = fixture();
    expect(
      resolveCaptureElement(
        layer,
        { programmeImage: 'https://example.test/image.png' },
        composition,
      ),
    ).toHaveProperty('src', 'https://example.test/image.png');
    expect(() =>
      resolveCaptureElement(layer, { programmeImage: 'asset:missing' }, composition),
    ).toThrow('unknown asset');
  });

  it('resolves image and sequence references after a whole ticker feed replaces compiled artwork', () => {
    const ticker = createLayerOfKind('ticker');
    if (ticker.element.type !== 'ticker') throw Error('Expected ticker.');
    ticker.element.items = [
      { id: 'original', width: 96, element: { type: 'image', src: 'asset:default-image' } },
    ];
    const feed = [
      { id: 'logo', width: 96, element: { type: 'image', src: 'asset:bound-image' } },
      {
        id: 'sequence',
        width: 128,
        element: createImageSequenceElement({
          frames: ['asset:default-image', 'asset:bound-image'],
        }),
      },
    ];
    const field = createFieldDefinition('array', {
      key: 'tickerFeed',
      defaultValue: JSON.parse(JSON.stringify(feed)) as FieldValue,
    });
    ticker.bindings = [{ fieldId: field.id, targetProperty: 'items' }];
    const composition = createComposition({ assets, layers: [ticker], dataFields: [field] });
    const compiled = compileDescriptor(composition).layers[0]!;
    expect(compiled.element).toMatchObject({
      items: [{ id: 'original', element: { src: assets[0]!.dataUri } }],
    });
    const captured = resolveCaptureElement(
      compiled,
      { tickerFeed: field.defaultValue },
      composition,
    );
    expect(captured).toMatchObject({
      items: [
        { id: 'logo', element: { src: assets[1]!.dataUri } },
        { id: 'sequence', element: { frames: assets.map((asset) => asset.dataUri) } },
      ],
    });
    expect(field.defaultValue).toEqual(feed);
    expect(ticker.element.items[0]!.element).toMatchObject({ src: 'asset:default-image' });
  });
});

describe('shader animation capture', () => {
  it('applies complete lifecycle scale and wipe samples for solid non-loop capture layers', () => {
    const composition = createComposition({ frameRate: 25 });
    const layer = createLayerOfKind('rectangle');
    layer.keyframes = composition.keyframes.map((keyframe, index) =>
      createLayerKeyframe(index * 12, defaultTransformForRole('rectangle', keyframe.role)),
    );
    layer.animationTracks.clipLeft = [
      createLayerPropertyKeyframe(0, 0.5),
      createLayerPropertyKeyframe(12, 0, { easing: 'linear' }),
    ];
    layer.animationTracks.clipRight = [
      createLayerPropertyKeyframe(0, 0.5),
      createLayerPropertyKeyframe(12, 0, { easing: 'linear' }),
    ];
    layer.animationTracks.scale = [
      createLayerPropertyKeyframe(0, 1),
      createLayerPropertyKeyframe(12, 1),
      createLayerPropertyKeyframe(15, 1.25),
      createLayerPropertyKeyframe(24, 0.05, { easing: 'linear' }),
    ];
    composition.layers = [layer];
    const compiled = compileDescriptor(composition).layers[0]!;
    runtime.presentation.mockClear();
    for (const frame of [0, 4, 8, 12, 18, 22, 24]) {
      const state = sampleCompiledLayerVisualState(compiled, frame);
      renderCaptureElementFrame({} as HTMLElement, compiled.element, state, (frame / 25) * 1000);
      expect(runtime.presentation).toHaveBeenLastCalledWith(
        expect.anything(),
        state,
        (frame / 25) * 1000,
      );
    }
    const first = runtime.presentation.mock.calls[0]![1];
    expect(first.paintTracks.clipLeft[0].value + first.paintTracks.clipRight[0].value).toBe(1);
    expect(runtime.presentation.mock.calls[4]![1].paintTracks.scale[0].value).toBeCloseTo(0.85);
  });
  it('applies the shared loop sample after binding, before drawing the exact capture timestamp', () => {
    const composition = createComposition({ frameRate: 25 });
    const layer = createLayerOfKind('rectangle');
    if (layer.element.type !== 'rectangle') throw Error('Expected rectangle');
    layer.element.fill = createShaderPaint({
      fragmentSource: `#pragma ograf tint color
const vec3 tint = vec3(1.0);
void mainImage(out vec4 c, in vec2 p) { c = vec4(tint, 1.0); }`,
    });
    layer.keyframes = composition.keyframes.map((keyframe, index) =>
      createLayerKeyframe(index * 12, defaultTransformForRole('rectangle', keyframe.role)),
    );
    layer.animationTracks['fill.parameters.tint.r'] = [
      createLayerPropertyKeyframe(0, 0),
      createLayerPropertyKeyframe(24, 1, { easing: 'linear' }),
    ];
    layer.loop = createLayerLoopClip({
      durationFrames: 25,
      activation: { type: 'lifecycle' },
      tracks: {
        'fill.parameters.tint.r': [
          createLayerPropertyKeyframe(0, 0.2),
          createLayerPropertyKeyframe(25, 0.4, { easing: 'linear' }),
        ],
      },
    });
    const field = createFieldDefinition('color', { key: 'tint', defaultValue: '#336699' });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'fill.parameters.tint' }];
    composition.layers = [layer];
    composition.dataFields = [field];
    const descriptor = compileDescriptor(composition),
      compiled = descriptor.layers[0]!;
    const data = { tint: '#336699' },
      frame = 18;
    const state = sampleCompiledLayerVisualState(
      compiled,
      frame,
      compiledLoopElapsedFrames(descriptor, compiled, frame),
      data,
    );
    const element = resolveCaptureElement(compiled, data, composition);
    let rendered = element;
    const order: string[] = [];
    runtime.paint.mockImplementation((_host, tracks, sampledFrame) => {
      order.push('uniforms');
      rendered = applyShaderAnimationValues(
        element,
        sampleShaderAnimationValues(element, tracks, sampledFrame),
      );
    });
    runtime.time.mockImplementation((_host, _element, timestamp) => {
      order.push('draw');
      expect(timestamp).toBe(720);
      const tint = getElementShaderPaint(rendered)!.parameters.tint as number[];
      expect(tint[0]).toBeCloseTo(0.248);
      expect(tint.slice(1)).toEqual([0.4, 0.6]);
    });
    renderCaptureElementFrame({} as HTMLElement, element, state, 720);
    expect(order).toEqual(['uniforms', 'draw']);
    expect(getElementShaderPaint(element)!.parameters.tint).toEqual([0.2, 0.4, 0.6]);
    runtime.paint.mockReset();
    runtime.time.mockReset();
  });

  it('waits for the latest shader draw after layout settles before declaring capture ready', async () => {
    const events: string[] = [];
    let finishRedraw = () => {};
    let finalWaitStarted = () => {};
    const enteredFinalWait = new Promise<void>((resolve) => {
      finalWaitStarted = resolve;
    });
    runtime.ready.mockReset();
    runtime.ready.mockImplementationOnce(async () => {
      events.push('initial');
    });
    runtime.ready.mockImplementationOnce(() => {
      events.push('latest');
      finalWaitStarted();
      return new Promise<void>((resolve) => {
        finishRedraw = resolve;
      });
    });
    vi.stubGlobal('document', { fonts: { ready: Promise.resolve() } });
    vi.stubGlobal('window', { setTimeout: vi.fn(() => 0) });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      events.push('layout');
      callback(0);
      return 0;
    });
    let settled = false;
    const capture = settleCaptureContent({
      querySelectorAll: () => [],
    } as unknown as HTMLElement).then(() => {
      settled = true;
    });
    await enteredFinalWait;
    expect(events).toEqual(['initial', 'layout', 'layout', 'latest']);
    expect(settled).toBe(false);
    finishRedraw();
    await capture;
    expect(settled).toBe(true);
  });
});
