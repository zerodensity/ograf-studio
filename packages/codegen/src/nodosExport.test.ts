import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultTransform,
  createFieldDefinition,
  createLayerKeyframe,
  createLayerOfKind,
  createMediaCue,
  createMediaPaint,
  createProject,
  createShaderPaint,
  syncShaderParameterFields,
} from '@ograf-editor/scene-model';
import { buildExportArtifactsWithRuntime } from './buildExportArtifacts';
import { buildNodosInputDeclarations } from './nodosInputs';
import { buildOfflinePreviewHtml } from './offlinePreview';
import { NODOS_INPUT_RUNTIME } from './offlinePreviewAssets';

function exportedPage() {
  const project = createProject();
  project.nodosTextureSlotLabels = { TextureInput1: 'Studio camera' };
  const composition = project.compositions[0]!;
  const layer = createLayerOfKind('rectangle');
  if (!('fill' in layer.element)) throw new Error('Expected fill');
  layer.element.fill = createMediaPaint({ source: { kind: 'live', tag: 'TextureInput1' } });
  composition.layers = [layer, { ...structuredClone(layer), id: 'second' }];
  composition.dataFields = [
    createFieldDefinition('text', {
      key: 'TitleInput1',
      label: 'Headline',
      defaultValue: 'Initial',
    }),
    createFieldDefinition('object', {
      key: 'Position',
      label: 'Position',
      nodosType: 'nos.fb.vec2',
      properties: [
        createFieldDefinition('number', { key: 'x' }),
        createFieldDefinition('number', { key: 'y' }),
      ],
      defaultValue: { x: 0, y: 0 },
    }),
    createFieldDefinition('text', {
      key: 'Internal',
      exposeToOgraf: false,
      defaultValue: 'Private',
    }),
    createFieldDefinition('text', { key: 'headline', defaultValue: 'Headline' }),
  ];
  composition.nodosInputFieldIds = composition.dataFields.slice(0, 2).map((field) => field.id);
  const artifacts = buildExportArtifactsWithRuntime(
    project,
    composition,
    'class GraphicElement {}',
  );
  const html = buildOfflinePreviewHtml(artifacts);
  const payload = JSON.parse(
    html.match(/<script type="application\/json" id="ograf-package">([\s\S]*?)<\/script>/)![1]!,
  );
  return { composition, html, payload, artifacts };
}

describe('Nodos inputs in ordinary exports', () => {
  it('declares only a selected title and a live texture while keeping other operator controls', () => {
    const project = createProject({ supportsNonRealTime: false });
    const composition = project.compositions[0]!;
    const title = createFieldDefinition('text', { key: 'TitleInput1', label: '' });
    composition.dataFields = [title, createFieldDefinition('text', { key: 'headline' })];
    const texture = createLayerOfKind('rectangle');
    const shader = createLayerOfKind('rectangle');
    if (texture.element.type !== 'rectangle' || shader.element.type !== 'rectangle')
      throw new Error('Expected rectangles');
    texture.element.fill = createMediaPaint({ source: { kind: 'live', tag: 'TextureInput1' } });
    shader.element.fill = createShaderPaint({
      fragmentSource:
        '#pragma ograf gain slider min(0) max(1)\nconst float gain = 0.5;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(gain); }',
    });
    for (const layer of [texture, shader]) {
      layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
    }
    composition.layers = [texture, shader];
    const build = () =>
      buildExportArtifactsWithRuntime(project, composition, 'class GraphicElement {}');
    expect(build().nodosInputContract).toMatchObject({
      inputs: [{ name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' }],
    });

    composition.nodosInputFieldIds = [title.id];
    const artifacts = build();
    expect(artifacts.errors).toEqual([]);
    const html = buildOfflinePreviewHtml(artifacts);
    const declarations = JSON.parse(
      html.match(/<script id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
    );
    expect(declarations).toEqual([
      { name: 'TitleInput1', type: 'string' },
      { name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' },
    ]);
    const properties = artifacts.manifest.schema!.properties!;
    expect(properties).toHaveProperty('headline');
    const shaderKey = Object.keys(properties).find((key) => key.endsWith('_gain'));
    expect(shaderKey).toBeDefined();

    delete composition.nodosInputFieldIds;
    expect(build().nodosInputContract).toMatchObject({
      inputs: [
        { name: 'TitleInput1', type: 'string' },
        { name: 'headline', type: 'string' },
        { name: shaderKey, type: 'double' },
        { name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' },
      ],
    });
  });

  it('declares exact names, native types and live textures in the normal HTML without a preset', () => {
    const { html, payload, artifacts } = exportedPage();
    const declarations = JSON.parse(
      html.match(/<script id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
    );
    expect(declarations).toEqual([
      { name: 'TitleInput1', type: 'string', displayName: 'Headline' },
      { name: 'Position', type: 'nos.fb.vec2' },
      { name: 'TextureInput1', type: 'nos.sys.vulkan.Texture', displayName: 'Studio camera' },
    ]);
    expect(payload.nodos.inputs).toEqual(declarations);
    expect(artifacts.manifest.schema).not.toHaveProperty('nodos');
    expect(JSON.stringify(payload.nodos)).not.toContain('Internal');
  });

  it('escapes duplicate labels and keeps all pin names distinct', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const displayName = 'İstanbul </script> & "مرحباً"';
    composition.dataFields = ['first', 'second'].map((key) =>
      createFieldDefinition('number', { key, label: ' ' + displayName + ' ' }),
    );
    composition.nodosInputFieldIds = composition.dataFields.map((field) => field.id);
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    const html = buildOfflinePreviewHtml(artifacts);
    const inputs = JSON.parse(
      html.match(/<script id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
    );
    expect(inputs).toEqual(
      ['first', 'second'].map((name) => ({ name, type: 'double', displayName })),
    );
  });

  it('preserves pins even when a saved label exceeds the ElectroNode UTF-8 limit or contains NUL', () => {
    const composition = createProject().compositions[0]!;
    const limit = 'ü'.repeat(16384);
    composition.dataFields = [limit, limit + 'a', 'bad\0name'].map((label, i) =>
      createFieldDefinition('text', { key: 'pin' + i, label }),
    );
    composition.nodosInputFieldIds = composition.dataFields.map((field) => field.id);
    expect(buildNodosInputDeclarations(composition)).toEqual([
      { name: 'pin0', type: 'string', displayName: limit },
      { name: 'pin1', type: 'string' },
      { name: 'pin2', type: 'string' },
    ]);
  });

  it('exports referenced texture slots and saved custom keys from a project with Studio labels', () => {
    const project = createProject({ supportsNonRealTime: false });
    project.nodosTextureSlotLabels = {
      TextureInput16: 'Studio Camera',
      'Camera.Legacy': 'Old camera',
      TextureInput1: 'Spare camera',
    };
    const composition = project.compositions[0]!;
    composition.layers = ['TextureInput16', 'Camera.Legacy', 'TextureInput16'].map((tag) => {
      const layer = createLayerOfKind('rectangle');
      if (layer.element.type !== 'rectangle') throw new Error('Expected rectangle');
      layer.element.fill = createMediaPaint({ source: { kind: 'live', tag } });
      layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
      return layer;
    });
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    expect(artifacts.errors).toEqual([]);
    const html = buildOfflinePreviewHtml(artifacts);
    const declarations = JSON.parse(
      html.match(/<script id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
    );
    expect(declarations).toEqual([
      { name: 'TextureInput16', type: 'nos.sys.vulkan.Texture', displayName: 'Studio Camera' },
      { name: 'Camera.Legacy', type: 'nos.sys.vulkan.Texture', displayName: 'Old camera' },
    ]);
  });

  it('keeps custom fills and cues in playback without declaring them or their labels as Nodos inputs', () => {
    const project = createProject({ supportsNonRealTime: false });
    const composition = project.compositions[0]!;
    const title = createFieldDefinition('text', { key: 'TextureInput8', label: '  ' });
    composition.dataFields = [title];
    composition.nodosInputFieldIds = [title.id];
    const layer = createLayerOfKind('rectangle');
    layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
    composition.layers = [layer];
    composition.backgroundPaint = createMediaPaint({
      source: {
        kind: 'live',
        inputType: 'other',
        tag: 'TextureInput8',
        studioLabel: 'Private background label',
      },
    });
    composition.mediaCues = [
      createMediaCue({
        sources: [
          {
            id: 'remote',
            name: 'External feed',
            kind: 'live',
            inputType: 'other',
            tag: 'Kamera İstanbul',
            studioLabel: 'Private cue label',
          },
          {
            id: 'native',
            name: 'Live camera',
            kind: 'live',
            inputType: 'nodos',
            tag: 'TextureInput16',
          },
        ],
        activeSourceId: 'remote',
        visual: { targetLayerId: layer.id, fit: 'cover', positionX: 0.5, positionY: 0.5 },
      }),
    ];
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    expect(artifacts.errors).toEqual([]);
    const html = buildOfflinePreviewHtml(artifacts);
    const expected = [
      { name: 'TextureInput8', type: 'string' },
      { name: 'TextureInput16', type: 'nos.sys.vulkan.Texture' },
    ];
    expect(artifacts.nodosInputContract).toMatchObject({ inputs: expected });
    expect(
      JSON.parse(
        html.match(/<script id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
      ),
    ).toEqual(expected);
    expect(
      artifacts.descriptor?.layers.find((item) => item.id === layer.id)?.element,
    ).toMatchObject({
      fill: { source: { kind: 'live', inputType: 'other', tag: 'Kamera İstanbul' } },
    });
    expect(artifacts.descriptor?.mediaCues?.[0]?.sources).toMatchObject([
      { id: 'remote', inputType: 'other', tag: 'Kamera İstanbul' },
      { id: 'native', inputType: 'nodos', tag: 'TextureInput16' },
    ]);
    expect(artifacts.mainJs).toContain('Kamera İstanbul');
    expect(html).not.toContain('Private cue label');
    expect(html).not.toContain('Private background label');
    expect(composition.backgroundPaint.source).toHaveProperty(
      'studioLabel',
      'Private background label',
    );
    expect(composition.mediaCues[0]!.sources[0]).toHaveProperty('studioLabel', 'Private cue label');
  });

  it('does not redeclare a deleted shader pin when a new parameter reuses the same field ID', () => {
    const project = createProject({ supportsNonRealTime: false });
    const composition = project.compositions[0]!;
    const title = createFieldDefinition('text', { key: 'TitleInput1' });
    const layer = createLayerOfKind('rectangle');
    if (layer.element.type !== 'rectangle') throw new Error('Expected rectangle');
    const shader = createShaderPaint({
      fragmentSource:
        '#pragma ograf gain slider min(0) max(1)\nconst float gain = 0.5;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(gain); }',
    });
    layer.element.fill = shader;
    layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
    composition.layers = [layer];
    composition.dataFields = [title];
    syncShaderParameterFields(composition, layer);
    const gain = composition.dataFields[1]!;
    composition.nodosInputFieldIds = [title.id, gain.id];
    const exportInputs = () =>
      buildExportArtifactsWithRuntime(project, composition, 'class GraphicElement {}')
        .nodosInputContract;
    expect(exportInputs()).toMatchObject({
      inputs: [
        { name: title.key, type: 'string' },
        { name: gain.key, type: 'double' },
      ],
    });

    shader.fragmentSource = 'void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }';
    syncShaderParameterFields(composition, layer);
    expect(composition.nodosInputFieldIds).toEqual([title.id]);

    shader.fragmentSource =
      '#pragma ograf gain toggle\nconst bool gain = true;\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(gain ? 1.0 : 0.0); }';
    syncShaderParameterFields(composition, layer);
    expect(composition.dataFields[1]).toMatchObject({ id: gain.id, type: 'boolean' });
    expect(exportInputs()).toMatchObject({ inputs: [{ name: title.key, type: 'string' }] });
  });

  it('connects an incoming texture canvas by tag and applies pin values received during load', async () => {
    const { payload } = exportedPage();
    let receive!: (values: Record<string, unknown>) => Promise<void> | void;
    const elements = new Map<string, { getFrame(): unknown; dataset: { sourceTag: string } }>();
    const canvas = {};
    const target = {
      setAttribute: vi.fn(),
      shadowRoot: { querySelector: vi.fn(() => canvas) },
      remove: vi.fn(),
      hidden: false,
    };
    const document = { createElement: vi.fn(() => target), body: { appendChild: vi.fn() } };
    const unsubscribe = vi.fn();
    const createBinding = new Function(
      'window',
      'document',
      'customElements',
      'HTMLElement',
      `${NODOS_INPUT_RUNTIME}; return createNodosInputBinding;`,
    )(
      {
        nodos: {
          onData: (listener: typeof receive) => {
            receive = listener;
            return unsubscribe;
          },
        },
      },
      document,
      {
        get: () => undefined,
        define: (
          name: string,
          element: { new (): { getFrame(): unknown; dataset: { sourceTag: string } } },
        ) => elements.set(name, new element()),
      },
      class {
        dataset = { sourceTag: 'TextureInput1' };
      },
    );
    const errors = vi.fn();
    const binding = createBinding(
      payload.nodos,
      { TitleInput1: 'Initial', Position: { x: 0, y: 0 }, headline: 'Headline' },
      errors,
    );
    expect(document.createElement).toHaveBeenCalledExactlyOnceWith('nodos-input');
    expect(target.setAttribute.mock.calls).toEqual([
      ['name', 'TextureInput1'],
      ['type', 'texture'],
    ]);
    expect(elements.get('zd-ograf-media')!.getFrame()).toBe(canvas);
    elements.get('zd-ograf-media')!.dataset.sourceTag = 'textureinput1';
    expect(elements.get('zd-ograf-media')!.getFrame()).toBeNull();
    receive({
      TitleInput1: 'Before load',
      Position: { x: 2, y: 3 },
      Internal: 'Ignore',
      headline: 'Ignore',
    });
    const graphic = { updateAction: vi.fn(async () => ({ statusCode: 200 })) };
    const play = vi.fn();
    await binding.start(graphic, async () => undefined, play);
    expect(graphic.updateAction).toHaveBeenCalledWith({
      data: { TitleInput1: 'Before load', Position: { x: 2, y: 3 } },
    });
    await receive({ Headline: 'Ignore', 'Studio camera': 'Ignore' });
    expect(graphic.updateAction).toHaveBeenCalledOnce();
    await receive({ TitleInput1: 'After load' });
    expect(graphic.updateAction).toHaveBeenLastCalledWith({ data: { TitleInput1: 'After load' } });
    expect(play).toHaveBeenCalledOnce();
    expect(errors).not.toHaveBeenCalled();
    binding.dispose();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(target.remove).toHaveBeenCalledOnce();
  });

  it('keeps browser playback independent of Nodos and reports invalid host declarations explicitly', () => {
    const factory = new Function(
      'window',
      `${NODOS_INPUT_RUNTIME}; return createNodosInputBinding;`,
    );
    expect(factory({})({ error: 'Invalid Nodos name' }, {}, vi.fn())).toBeNull();
    expect(() => factory({ nodos: {} })({ error: 'Invalid Nodos name' }, {}, vi.fn())).toThrow(
      'Invalid Nodos name',
    );
    const project = createProject();
    const composition = project.compositions[0]!;
    composition.dataFields = [createFieldDefinition('text', { key: 'Resolution' })];
    composition.nodosInputFieldIds = [composition.dataFields[0]!.id];
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    expect(artifacts.valid).toBe(true);
    expect(artifacts.nodosInputContract).toHaveProperty('error');
    expect(() => buildOfflinePreviewHtml(artifacts)).not.toThrow();
  });
});
