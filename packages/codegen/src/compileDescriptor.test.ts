import { getElementShaderPaint } from '@ograf-editor/scene-model';
import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createCustomActionDefinition,
  createFieldDefinition,
  createKeyframe,
  createLayerKeyframe,
  createLayerPropertyKeyframe,
  createLayerOfKind,
  createLayerVisualRule,
  createMediaCue,
  createAsset,
  createProject,
  createImageElement,
  createTextElement,
  createTickerElement,
  createTransition,
  assetReference,
  materializeLowerThird,
  type Composition,
  type Layer,
} from '@ograf-editor/scene-model';
import { compileDescriptor } from './compileDescriptor';
import { buildExportArtifactsWithRuntime, generateMainJs } from './buildExportArtifacts';

function compositionWith(layers: Layer[], overrides: Partial<Composition> = {}): Composition {
  const composition = createComposition({ layers, ...overrides });
  for (const layer of layers) {
    layer.keyframes = [createLayerKeyframe(0, POSE)];
  }
  return composition;
}

const POSE = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
  opacity: 1,
  transformOriginX: 0.5,
  transformOriginY: 0.5,
};

describe('compileDescriptor', () => {
  it('includes author-chosen keys only for keyed layers in the exported descriptor', () => {
    const keyed = createLayerOfKind('text');
    keyed.exportKey = 'scoreline';
    const unkeyed = createLayerOfKind('rectangle');
    const descriptor = compileDescriptor(compositionWith([keyed, unkeyed]));
    expect(descriptor.layers[0]).toMatchObject({ id: keyed.id, exportKey: 'scoreline' });
    expect(descriptor.layers[1]).not.toHaveProperty('exportKey');
    expect(generateMainJs(descriptor, 'class GraphicElement {}')).toContain(
      '"exportKey":"scoreline"',
    );
  });

  it('retains keyboard events, guards, delayed targets and data actions in standalone output', () => {
    const layer = createLayerOfKind('rectangle');
    const field = createFieldDefinition('integer', { key: 'count', defaultValue: 0 });
    layer.visualRules = [
      createLayerVisualRule({
        trigger: 'key-down',
        keyboard: { key: 'A', ctrl: true, alt: false, repeat: true },
        delayFrames: 7,
        conditions: [{ fieldId: field.id, sourcePath: [], operator: 'less-than', value: 5 }],
        actions: [
          { type: 'set-data', fieldId: field.id, mode: 'increase', value: 1 },
          { type: 'toggle-visibility', targetLayerId: layer.id, transitionFrames: 8 },
        ],
      }),
    ];
    const descriptor = compileDescriptor(compositionWith([layer], { dataFields: [field] }));
    expect(descriptor.layers[0]!.visualRules?.[0]).toMatchObject({
      trigger: 'key-down',
      keyboard: { key: 'a', ctrl: true, alt: false, repeat: true },
      delayFrames: 7,
      conditions: [{ dataKey: 'count', operator: 'less-than', value: 5 }],
      actions: [
        { type: 'set-data', dataKey: 'count', mode: 'increase', value: 1 },
        { type: 'toggle-visibility', targetLayerId: layer.id, transitionFrames: 8 },
      ],
    });
    expect(descriptor.layers[0]!.visualRules?.[0]?.keyboard).not.toBe(
      layer.visualRules[0]!.keyboard,
    );
  });
  it('publishes typewriter replay duration on its OGraf custom action', () => {
    const text = createLayerOfKind('text');
    if (text.element.type !== 'text') throw new Error('Expected text layer.');
    text.element.textAnimation = {
      ...text.element.textAnimation,
      type: 'typewriter',
      durationFrames: 18,
      customActionId: 'retype',
    };
    const descriptor = compileDescriptor(
      compositionWith([text], {
        customActions: [createCustomActionDefinition({ actionId: 'retype', name: 'Retype' })],
      }),
    );
    expect(descriptor.customActions).toEqual([
      expect.objectContaining({ id: 'retype', durationFrames: 18 }),
    ]);
  });

  it('carries a word reveal preset and its replay duration into playout', () => {
    const text = createLayerOfKind('text');
    if (text.element.type !== 'text') throw new Error('Expected text layer.');
    text.element.textAnimation = {
      ...text.element.textAnimation,
      type: 'word-reveal',
      durationFrames: 16,
      customActionId: 'reveal',
    };
    const descriptor = compileDescriptor(
      compositionWith([text], {
        customActions: [createCustomActionDefinition({ actionId: 'reveal', name: 'Reveal' })],
      }),
    );
    expect(descriptor.layers[0]?.element).toMatchObject({
      type: 'text',
      textAnimation: { type: 'word-reveal', durationFrames: 16 },
    });
    expect(descriptor.customActions).toContainEqual(
      expect.objectContaining({ id: 'reveal', durationFrames: 16 }),
    );
  });

  it('retains only active Auto layout parent relationships for runtime flow', () => {
    const parent = createLayerOfKind('rectangle');
    const child = createLayerOfKind('text');
    child.parentId = parent.id;
    parent.autoLayout = {
      ...parent.autoLayout,
      direction: 'horizontal',
      gap: 18,
      paddingLeft: 12,
      hugWidth: true,
    };
    const descriptor = compileDescriptor(compositionWith([parent, child]));
    expect(descriptor.layers[0]!.autoLayout).toMatchObject({
      direction: 'horizontal',
      gap: 18,
      paddingLeft: 12,
      hugWidth: true,
    });
    expect(descriptor.layers[1]!.layoutParentId).toBe(parent.id);
  });
  it('preserves shader source and playback controls in the compiled and exported descriptor', () => {
    const shader = createLayerOfKind('shader');
    const paint = getElementShaderPaint(shader.element)!;
    paint.fragmentSource =
      '// Author comment\r\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(p / iResolution.xy, sin(iTime), 1.); }\n';
    paint.speed = 0.5;
    paint.resolutionScale = 0.75;
    const descriptor = compileDescriptor(compositionWith([shader]));
    expect(descriptor.layers[0]!.element).toEqual(shader.element);
    const mainJs = generateMainJs(descriptor, 'class GraphicElement {}');
    const exported = JSON.parse(mainJs.match(/const exportedDescriptor = (.*);/)![1]!);
    expect(exported.layers[0].element).toEqual(shader.element);
  });

  it('carries composition settings through to the descriptor', () => {
    const composition = compositionWith([], { width: 1280, height: 720, frameRate: 50 });
    const descriptor = compileDescriptor(composition);
    expect(descriptor.width).toBe(1280);
    expect(descriptor.height).toBe(720);
    expect(descriptor.frameRate).toBe(50);
  });

  it('excludes guide layers from the compiled output', () => {
    const normal = createLayerOfKind('rectangle');
    const guide = createLayerOfKind('rectangle');
    guide.isGuide = true;
    const descriptor = compileDescriptor(compositionWith([normal, guide]));
    expect(descriptor.layers.map((l) => l.id)).toEqual([normal.id]);
  });

  it('keeps authoring-only layout relationships out of the runtime descriptor', () => {
    const parent = createLayerOfKind('rectangle');
    const child = createLayerOfKind('text');
    parent.isLocked = true;
    parent.groupId = 'lower-third';
    child.groupId = 'lower-third';
    child.parentId = parent.id;
    child.constraints = { horizontal: 'right', vertical: 'bottom' };
    const composition = compositionWith([parent, child]);
    composition.layout.showTitleSafe = true;
    composition.layout.dimOutsideCanvas = true;
    composition.layout.presentationBackground = 'still-image';
    composition.layout.presentationBackgroundImageSource =
      'data:image/png;base64,editor-only-presentation-image';
    composition.layout.presentationBackgroundImageName = 'background.png';
    composition.layout.guides.push({ id: 'guide-v', axis: 'vertical', position: 960 });
    composition.layout.timelineFolders.push({
      id: 'folder-day-one',
      name: 'Day 1',
      color: '#7c6cff',
      layerIds: [parent.id, child.id],
    });
    composition.components.push({
      id: 'component-lower-third',
      name: 'Reusable Lower Third',
      layers: [structuredClone(parent), structuredClone(child)],
      dataFields: [],
    });

    const serialized = JSON.stringify(compileDescriptor(composition));

    expect(serialized).not.toContain('isLocked');
    expect(serialized).not.toContain('groupId');
    expect(serialized).not.toContain('parentId');
    expect(serialized).not.toContain('constraints');
    expect(serialized).not.toContain('showTitleSafe');
    expect(serialized).not.toContain('dimOutsideCanvas');
    expect(serialized).not.toContain('presentationBackground');
    expect(serialized).not.toContain('editor-only-presentation-image');
    expect(serialized).not.toContain('background.png');
    expect(serialized).not.toContain('guide-v');
    expect(serialized).not.toContain('folder-day-one');
    expect(serialized).not.toContain('component-lower-third');
    expect(serialized).not.toContain('Reusable Lower Third');
  });

  it('preserves fit-to-width text sizing in the compiled runtime descriptor', () => {
    const text = createLayerOfKind('text');
    if (text.element.type !== 'text') throw new Error('Expected text layer.');
    text.element.autoFit = 'fit-to-width';

    const descriptor = compileDescriptor(compositionWith([text]));

    expect(descriptor.layers[0]!.element).toMatchObject({
      type: 'text',
      autoFit: 'fit-to-width',
    });
  });

  it('preserves squeeze text sizing in the compiled runtime descriptor', () => {
    const text = createLayerOfKind('text');
    if (text.element.type !== 'text') throw new Error('Expected text layer.');
    text.element.autoFit = 'squeeze';

    const descriptor = compileDescriptor(compositionWith([text]));

    expect(descriptor.layers[0]!.element).toMatchObject({
      type: 'text',
      autoFit: 'squeeze',
    });
  });

  it('compiles only clipping parent relationships and preserves gradient paint', () => {
    const parent = createLayerOfKind('rectangle');
    const child = createLayerOfKind('rectangle');
    parent.clipChildren = true;
    child.parentId = parent.id;
    child.blendMode = 'multiply';
    if (child.element.type !== 'rectangle') throw new Error('Expected rectangle.');
    child.element.fill = {
      type: 'linear',
      angle: 90,
      stops: [
        { offset: 0, color: '#ffffff', opacity: 0.3 },
        { offset: 1, color: '#00133f', opacity: 0.4 },
      ],
    };

    const descriptor = compileDescriptor(compositionWith([parent, child]));

    expect(descriptor.layers[0]!.clipParentId).toBeNull();
    expect(descriptor.layers[1]!.clipParentId).toBe(parent.id);
    expect(descriptor.layers[1]!.blendMode).toBe('multiply');
    expect(descriptor.layers[1]!.element).toMatchObject({ fill: child.element.fill });
  });

  it('compiles the default lower-third wipe as only ordinary layers and clip relations', () => {
    const composition = createComposition();
    const result = materializeLowerThird(composition);
    const descriptor = compileDescriptor(composition);
    const panel = descriptor.layers.find((layer) => layer.id === result.layers.panel)!;
    const children = descriptor.layers.filter((layer) => layer.id !== panel.id);
    const serialized = JSON.stringify(descriptor);

    expect(panel.clipParentId).toBeNull();
    expect(children.every((layer) => layer.clipParentId === panel.id)).toBe(true);
    expect(serialized).not.toContain('clipChildren');
    expect(serialized).not.toContain('parentId');
    expect(serialized).not.toContain('groupId');
  });

  it('resolves a binding fieldId to the field key as dataKey', () => {
    const layer = createLayerOfKind('text');
    const field = createFieldDefinition('text', { key: 'headline', label: 'Headline' });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'content' }];
    const descriptor = compileDescriptor(compositionWith([layer], { dataFields: [field] }));
    // The runtime only ever sees data keyed by the public field key, never internal field ids.
    expect(descriptor.layers[0]!.bindings).toEqual([
      { dataKey: 'headline', targetProperty: 'content' },
    ]);
  });

  it('drops a binding whose field no longer exists', () => {
    const layer = createLayerOfKind('text');
    layer.bindings = [{ fieldId: 'field-that-was-deleted', targetProperty: 'content' }];
    const descriptor = compileDescriptor(compositionWith([layer], { dataFields: [] }));
    expect(descriptor.layers[0]!.bindings).toEqual([]);
  });

  it('compiles multiple bindings on one layer without exposing internal field ids', () => {
    const layer = createLayerOfKind('text');
    const content = createFieldDefinition('text', { key: 'headline' });
    const color = createFieldDefinition('color', { key: 'headline_color' });
    layer.bindings = [
      { fieldId: content.id, targetProperty: 'content' },
      { fieldId: color.id, targetProperty: 'color' },
    ];

    const descriptor = compileDescriptor(
      compositionWith([layer], { dataFields: [content, color] }),
    );

    expect(descriptor.layers[0]!.bindings).toEqual([
      { dataKey: 'headline', targetProperty: 'content' },
      { dataKey: 'headline_color', targetProperty: 'color' },
    ]);
  });

  it('resolves embedded images named by a binding value map for image layers, ticker items and ticker feeds', () => {
    const reference = assetReference('station-logo');
    const stored = 'data:image/png;base64,Yg==';
    const inline = 'data:image/png;base64,YQ==';
    const field = createFieldDefinition('text', { key: 'station', defaultValue: 'main' });
    const feed = (src: string) =>
      JSON.stringify([{ id: 'logo', width: 80, element: createImageElement({ src }) }]);

    const image = createLayerOfKind('image');
    image.bindings = [
      {
        fieldId: field.id,
        targetProperty: 'src',
        valueMap: { main: reference, guest: inline, none: '', missing: 'asset:removed' },
      },
    ];
    const ticker = createLayerOfKind('ticker');
    ticker.element = createTickerElement({
      items: [
        { id: 'logo', width: 80, element: createImageElement({ src: inline }) },
        { id: 'label', width: 200, element: createTextElement({ content: 'News' }) },
      ],
    });
    ticker.bindings = [
      { fieldId: field.id, targetProperty: 'items.logo.src', valueMap: { main: reference } },
      { fieldId: field.id, targetProperty: 'items', valueMap: { main: feed(reference) } },
      { fieldId: field.id, targetProperty: 'items.label.content', valueMap: { main: reference } },
    ];

    const composition = compositionWith([image, ticker], {
      dataFields: [field],
      assets: [createAsset({ id: 'station-logo', mimeType: 'image/png', dataUri: stored })],
    });
    const descriptor = compileDescriptor(composition);
    const valueMaps = (index: number) =>
      descriptor.layers[index]!.bindings!.map((binding) => binding.valueMap);

    // Playback loads these values as image addresses: a project reference must become its image.
    expect(valueMaps(0)).toEqual([
      { main: stored, guest: inline, none: '', missing: 'asset:removed' },
    ]);
    expect(valueMaps(1)).toEqual([
      { main: stored },
      { main: feed(stored) },
      // Words stay words, even when they look like a reference.
      { main: reference },
    ]);
    // A reference to an image that is gone stays as written: Preview keeps running without that
    // image and the export refuses the package, naming the reference.
    const project = createProject({
      compositions: [composition],
      mainCompositionId: composition.id,
    });
    expect(() =>
      buildExportArtifactsWithRuntime(project, composition, 'class GraphicElement {}'),
    ).toThrow('Cannot package unknown asset reference "asset:removed"');
  });

  it('preserves portable text stroke fields and its independent width track', () => {
    const text = createLayerOfKind('text');
    if (text.element.type !== 'text') throw new Error('Expected text layer.');
    text.element.strokeColor = '#001122';
    text.element.strokeWidth = 2;
    text.animationTracks.strokeWidth = [
      createLayerPropertyKeyframe(0, 0, { easing: 'linear' }),
      createLayerPropertyKeyframe(10, 6, { easing: 'linear' }),
    ];

    const descriptor = compileDescriptor(compositionWith([text]));

    expect(descriptor.layers[0]!.element).toMatchObject({
      type: 'text',
      strokeColor: '#001122',
      strokeWidth: 2,
    });
    expect(descriptor.layers[0]!.animationTracks.strokeWidth?.map((key) => key.value)).toEqual([
      0, 6,
    ]);
  });

  it('preserves each layer independent animation key timing', () => {
    const layer = createLayerOfKind('rectangle');
    layer.keyframes = [
      createLayerKeyframe(2, POSE),
      createLayerKeyframe(19, { ...POSE, x: 500 }, { easing: 'ease-out' }),
    ];
    const descriptor = compileDescriptor(createComposition({ layers: [layer] }));
    expect(descriptor.layers[0]!.keyframes.map((keyframe) => keyframe.frame)).toEqual([2, 19]);
    expect(descriptor.layers[0]!.keyframes[1]!.easing).toBe('ease-out');
  });

  it('carries layer effects into the runtime descriptor', () => {
    const layer = createLayerOfKind('text');
    layer.effects.blur = 2;
    layer.effects.dropShadowEnabled = true;
    const descriptor = compileDescriptor(compositionWith([layer]));
    expect(descriptor.layers[0]!.effects).toMatchObject({
      blur: 2,
      dropShadowEnabled: true,
    });
  });

  it('preserves independent property keys and custom curves in the runtime descriptor', () => {
    const layer = createLayerOfKind('rectangle');
    layer.keyframes = [createLayerKeyframe(0, POSE)];
    layer.animationTracks.x = [
      createLayerPropertyKeyframe(0, 0),
      createLayerPropertyKeyframe(17, 500, {
        easing: 'linear',
        curve: { x1: 0.2, y1: 0.8, x2: 0.7, y2: 0.1 },
      }),
    ];

    const descriptor = compileDescriptor(createComposition({ layers: [layer] }));

    expect(descriptor.layers[0]!.animationTracks.x?.map((keyframe) => keyframe.frame)).toEqual([
      0, 17,
    ]);
    expect(descriptor.layers[0]!.animationTracks.x?.[1]?.curve).toEqual({
      x1: 0.2,
      y1: 0.8,
      x2: 0.7,
      y2: 0.1,
    });
  });

  it('compiles explicit lifecycle boundaries separately from pausable steps', () => {
    const start = createKeyframe({ name: 'Start', role: 'start' });
    const step = createKeyframe({ name: 'Step 1', role: 'step' });
    const end = createKeyframe({ name: 'End', role: 'end' });
    const composition = createComposition({
      keyframes: [start, step, end],
      transitions: [
        createTransition(start.id, step.id, { durationFrames: 10 }),
        createTransition(step.id, end.id, { durationFrames: 20 }),
      ],
    });
    const descriptor = compileDescriptor(composition);
    expect(descriptor.stepCount).toBe(1);
    expect(descriptor.stepKeyframeIds).toEqual([step.id]);
    expect(descriptor.startKeyframeId).toBe(start.id);
    expect(descriptor.endKeyframeId).toBe(end.id);
    expect(descriptor.keyframes.map((k) => k.frame)).toEqual([0, 10, 30]);
  });

  it('supports an explicit zero-step graphic', () => {
    const start = createKeyframe({ name: 'Start', role: 'start' });
    const end = createKeyframe({ name: 'End', role: 'end' });
    const descriptor = compileDescriptor(
      createComposition({
        keyframes: [start, end],
        transitions: [createTransition(start.id, end.id)],
      }),
    );
    expect(descriptor.stepCount).toBe(0);
    expect(descriptor.stepKeyframeIds).toEqual([]);
  });

  it('compiles Media Cues and materializes the active video source onto its target layer', () => {
    const target = createLayerOfKind('rectangle');
    const composition = compositionWith([target]);
    composition.assets.push(
      createAsset({
        id: 'clip',
        kind: 'media',
        mimeType: 'video/mp4',
        dataUri: 'data:video/mp4;base64,AAAA',
      }),
    );
    composition.mediaCues.push(
      createMediaCue({
        id: 'cue',
        sources: [
          { id: 'source', name: 'Clip', kind: 'clip', mediaType: 'video', src: 'asset:clip' },
        ],
        activeSourceId: 'source',
        trimStartMs: 250,
        visual: { targetLayerId: target.id, fit: 'contain', positionX: 0.25, positionY: 0.75 },
      }),
    );
    const descriptor = compileDescriptor(composition);
    expect(descriptor.mediaCues?.[0]?.sources[0]).toMatchObject({
      src: 'data:video/mp4;base64,AAAA',
    });
    expect(descriptor.layers[0]!.element).toMatchObject({
      fill: {
        type: 'media',
        source: { kind: 'clip', src: 'data:video/mp4;base64,AAAA' },
        fit: 'contain',
        positionX: 0.25,
        positionY: 0.75,
        offsetMs: 250,
      },
    });
  });

  it('rejects a descriptor without both lifecycle boundaries', () => {
    const only = createKeyframe({ name: 'Step 1', role: 'step' });
    expect(() => compileDescriptor(createComposition({ keyframes: [only] }))).toThrow(
      /start and end/,
    );
  });
});
