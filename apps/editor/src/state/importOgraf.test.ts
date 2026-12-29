import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  createCustomActionDefinition,
  createRendererPluginSnapshot,
  createShaderPaint,
  getElementShaderPaint,
  createFieldDefinition,
  createLayerKeyframe,
  createLayerOfKind,
  createMediaPaint,
  createProject,
  createTilingPattern,
  addTilingPatternLayer,
  defaultTransformFor,
  setTilingPattern,
  setLayerLighting,
  createLayerLoopClip,
  syncCompositionShaderParameterFields,
} from '@ograf-editor/scene-model';
import {
  assembleManifest,
  compileDataSchema,
  compileDescriptor,
  generateMainJs,
  buildExportArtifactsWithRuntime,
  buildCoordinatedExportArtifactsWithRuntime,
} from '@ograf-editor/codegen';
import { OGRAF_MANIFEST_SCHEMA_URL, type OGrafManifest } from '@ograf-editor/ograf-types';
import { importOgrafData } from './importOgraf';
import { addPackageFiles } from './exportPackage';
import { createTransitionLogicNewsExample } from '../examples/transitionLogicNews';
import { resolveProjectSetTemplate } from './projectSet';

async function packageBytes(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [path, contents] of Object.entries(files)) zip.file(path, contents);
  return zip.generateAsync({ type: 'uint8array' });
}

it('rejects a legacy project filename through Import OGraf', async () => {
  await expect(importOgrafData('Legacy.OGP', new Uint8Array())).rejects.toThrow(
    /no longer supports \.ogp/i,
  );
});

describe('imported output layers', () => {
  it.each(['manifest-only', 'compiled-descriptor', 'embedded-project'] as const)(
    'uses manifest metadata over stale source metadata in %s recovery',
    async (mode) => {
      const project = createProject({ outputLayer: 99 });
      const composition = project.compositions[0]!;
      const descriptor = compileDescriptor(composition);
      const original = assembleManifest(project, composition, descriptor);
      for (const value of [-5, 0, Number.MAX_SAFE_INTEGER, undefined, '12', 1.5, null, 2 ** 53]) {
        const manifest = { ...original, v_layer: value };
        const files: Record<string, string> = { 'graphic.ograf.json': JSON.stringify(manifest) };
        if (mode === 'compiled-descriptor')
          files['main.js'] = generateMainJs(descriptor, 'class GraphicElement {}');
        if (mode === 'embedded-project') files['source.ogs'] = JSON.stringify(project);
        const result = await importOgrafData('layers.ograf.zip', await packageBytes(files));
        expect(result.mode).toBe(mode);
        expect(result.project.outputLayer).toBe(Number.isSafeInteger(value) ? value : 0);
        expect(result.warnings.some((warning) => warning.includes('/v_layer'))).toBe(
          value !== undefined && !Number.isSafeInteger(value),
        );
      }
      expect(project.outputLayer).toBe(99);
    },
  );
});

describe('frame cues in single-template exports', () => {
  it('round-trips cue identity, authored order and JSON payload outside the manifest', async () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    composition.frameCues = [
      { id: 'later', name: 'Later', frame: 10, payload: { team: 'home' } },
      { id: 'start', name: 'Start', frame: 0, payload: null },
      { id: 'also-start', name: 'Also start', frame: 0 },
    ];
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    expect(artifacts.errors).toEqual([]);
    expect(artifacts.manifest).not.toHaveProperty('frameCues');
    expect(artifacts.descriptor?.frameCues).toEqual(composition.frameCues);
    expect(artifacts.descriptor?.frameCues).not.toBe(composition.frameCues);
    const zip = new JSZip();
    addPackageFiles(zip, artifacts);
    const imported = await importOgrafData(
      'frame-cues.ograf.zip',
      await zip.generateAsync({ type: 'uint8array' }),
    );
    expect(imported.mode).toBe('compiled-descriptor');
    expect(imported.project.compositions[0]!.frameCues).toEqual(composition.frameCues);
  });

  it('reports out-of-range cues rather than exporting a silent substitute', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    composition.frameCues = [{ id: 'past-end', name: 'Past End', frame: 999999 }];
    const artifacts = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
    );
    expect(artifacts.errors.join(' ')).toMatch(/Frame cue 1 must be on a whole frame/);
  });

  it('warns about malformed imported cue metadata without losing other editable content', async () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const title = createLayerOfKind('text');
    if (title.element.type !== 'text') throw new Error('Expected text');
    title.element.content = 'Original title';
    composition.layers.push(title);
    const descriptor = compileDescriptor(composition);
    descriptor.frameCues = [{ id: 'bad', name: 'Outside', frame: 99999 }];
    const manifest = assembleManifest(project, composition, descriptor);
    const imported = await importOgrafData(
      'frame-cues.ograf.zip',
      await packageBytes({
        'graphic.ograf.json': JSON.stringify(manifest),
        'main.js': generateMainJs(descriptor, 'class GraphicElement {}'),
      }),
    );
    expect(imported.mode).toBe('compiled-descriptor');
    expect(imported.warnings.join(' ')).toMatch(/Ignored frame cues.*whole frame/);
    expect(imported.project.compositions[0]!.frameCues).toEqual([]);
    expect(imported.project.compositions[0]!.layers).toMatchObject([
      { element: { type: 'text', content: 'Original title' } },
    ]);
  });
});

describe('Nodos input selection in single-template packages', () => {
  it.each(['selected', 'empty', 'legacy'] as const)(
    'preserves the %s selection through ZIP export, import and re-export',
    async (selection) => {
      const project = createProject({ supportsNonRealTime: false });
      const composition = project.compositions[0]!;
      const title = createFieldDefinition('text', { key: 'TitleInput1' });
      const positions = createFieldDefinition('array', {
        key: 'Positions',
        defaultValue: [3],
        items: createFieldDefinition('integer', {
          key: 'item',
          defaultValue: 0,
          ...(selection === 'selected' ? { nodosType: 'ushort' } : {}),
        }),
      });
      const headline = createFieldDefinition('text', { key: 'headline' });
      const hidden = createFieldDefinition('text', { key: 'hidden', exposeToOgraf: false });
      const live = createLayerOfKind('rectangle');
      if (live.element.type !== 'rectangle') throw new Error('Expected a rectangle');
      live.element.fill = createMediaPaint({ source: { kind: 'live', tag: 'TextureInput1' } });
      live.keyframes = [createLayerKeyframe(0, defaultTransformFor('rectangle'))];
      composition.layers = [live];
      composition.dataFields = [title, positions, headline, hidden];
      if (selection === 'selected')
        composition.nodosInputFieldIds = [title.id, positions.id, hidden.id];
      else if (selection === 'legacy') delete composition.nodosInputFieldIds;

      const build = (source: typeof project) =>
        buildExportArtifactsWithRuntime(source, source.compositions[0]!, 'class GraphicElement {}');
      const first = build(project);
      expect(first.errors).toEqual([]);
      const zip = new JSZip();
      addPackageFiles(zip, first);
      const imported = await importOgrafData(
        'nodos.ograf.zip',
        await zip.generateAsync({ type: 'uint8array' }),
      );
      expect(imported.mode).toBe('compiled-descriptor');
      const restored = imported.project.compositions[0]!;
      expect(restored.dataFields.find((field) => field.key === title.key)?.id).not.toBe(title.id);
      const selectionKeys = restored.nodosInputFieldIds?.map(
        (id) => restored.dataFields.find((field) => field.id === id)?.key,
      );
      expect(selectionKeys).toEqual(
        selection === 'selected'
          ? ['TitleInput1', 'Positions', 'hidden']
          : selection === 'empty'
            ? []
            : undefined,
      );
      const second = build(imported.project);
      expect(second.errors).toEqual([]);
      expect(second.manifest.schema?.properties).toHaveProperty('headline');
      expect(second.nodosInputContract).toEqual(first.nodosInputContract);
      if (selection === 'selected') {
        expect(second.nodosInputContract).toMatchObject({
          inputs: [
            { name: 'TitleInput1', type: 'string' },
            { name: 'Positions', type: '[ushort]' },
            { name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' },
          ],
        });
      }
    },
  );
});

describe('coordinated package import protection', () => {
  const manifest = {
    $schema: OGRAF_MANIFEST_SCHEMA_URL,
    id: 'news-transition-logic',
    name: 'News Transition Logic',
    main: 'main.js',
    supportsRealTime: true,
    supportsNonRealTime: true,
  };

  it('refuses the exported news runtime instead of silently recovering an empty single template', async () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const artifacts = buildCoordinatedExportArtifactsWithRuntime(
      {
        id: set.id,
        name: set.name,
        definition: set.transitionLogic!,
        componentAssets: set.componentAssets ?? [],
        templates: set.templates.map((template) => ({
          id: template.id,
          name: template.name,
          project: resolveProjectSetTemplate(set, template.id),
        })),
      },
      'export class CoordinatedGraphicElement {}',
    );
    expect(artifacts.errors).toEqual([]);
    const zip = await packageBytes({
      [artifacts.manifestFileName]: JSON.stringify(artifacts.manifest),
      'main.js': artifacts.mainJs,
    });
    await expect(importOgrafData('news.ograf.zip', zip)).rejects.toThrow(
      /coordinated playout runtime package.*original \.ogs/,
    );
  });

  it('recognizes a coordinated manifest even when main.js is not supplied', async () => {
    await expect(
      importOgrafData(
        'news.ograf.json',
        JSON.stringify({
          ...manifest,
          v_ografTransitionLogic: { version: 1 },
        }),
      ),
    ).rejects.toThrow('coordinated playout runtime package');
  });

  it.each(['const', 'let', 'var'])(
    'recognizes a %s descriptor without evaluating runtime JavaScript or preferring partial source',
    async (declaration) => {
      const partialSource = createProject({ name: 'Only one template' });
      const zip = await packageBytes({
        'news.ograf.json': JSON.stringify(manifest),
        'main.js': `throw new Error("Runtime must never execute"); ${declaration} exportedTransitionDescriptor = {};`,
        'source.ogs': JSON.stringify(partialSource),
      });
      await expect(importOgrafData('news.ograf.zip', zip)).rejects.toThrow(
        'cannot recover its complete template set',
      );
    },
  );
});

it('recovers pinned chart providers from a compiled package without executing plugin code', async () => {
  const project = createProject();
  const composition = project.compositions[0]!;
  const plugin = createRendererPluginSnapshot({
    manifest: {
      schemaVersion: 1,
      apiVersion: 1,
      kind: 'chart',
      id: 'test.chart',
      version: '1.0.0',
      name: 'Pinned Chart',
      presets: ['bar'],
      license: 'MIT',
    },
    source: 'throw new Error("Do not execute while importing"); export default {};\n',
    licenseText: 'MIT imported license\n',
  });
  const layer = createLayerOfKind('chart');
  if (layer.element.type !== 'chart') throw new Error('Expected chart');
  layer.element.provider = {
    id: plugin.manifest.id,
    version: plugin.manifest.version,
    sha256: plugin.sha256,
  };
  layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('chart'))];
  composition.layers = [layer];
  composition.rendererPlugins = [plugin];
  const artifacts = buildExportArtifactsWithRuntime(
    project,
    composition,
    'class GraphicElement {}',
  );
  expect(artifacts.errors).toEqual([]);
  const files = {
    [artifacts.manifestFileName]: JSON.stringify(artifacts.manifest),
    'main.js': artifacts.mainJs,
    ...Object.fromEntries(artifacts.resources.map((resource) => [resource.path, resource.data])),
  };
  const imported = await importOgrafData('pinned-chart.ograf.zip', await packageBytes(files));
  expect(imported.mode).toBe('compiled-descriptor');
  expect(imported.project.compositions[0]!.rendererPlugins).toEqual([plugin]);
  expect(imported.project.compositions[0]!.layers[0]!.element).toMatchObject({
    type: 'chart',
    provider: { id: plugin.manifest.id, version: plugin.manifest.version, sha256: plugin.sha256 },
  });
  const sourcePath = artifacts.resources.find((resource) =>
    resource.path.endsWith('/renderer.js'),
  )!.path;
  files[sourcePath] = 'export default { changed: true };';
  await expect(
    importOgrafData('tampered-chart.ograf.zip', await packageBytes(files)),
  ).rejects.toThrow('package source differs');
});

it('imports editable text with independent fill and outline shader fields', async () => {
  const project = createProject();
  const composition = project.compositions[0]!;
  const layer = createLayerOfKind('text');
  if (layer.element.type !== 'text') throw new Error('Expected text');
  layer.element.content = 'Editable OGraf Studio';
  layer.element.fill = createShaderPaint();
  layer.element.strokePaint = createShaderPaint();
  layer.element.strokeWidth = 32;
  layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('text'))];
  composition.layers = [layer];
  const descriptor = compileDescriptor(composition);
  const manifest = assembleManifest(project, composition, descriptor);
  const imported = await importOgrafData(
    'editable-title.ograf.zip',
    await packageBytes({
      [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
      'main.js': generateMainJs(descriptor, ''),
    }),
  );
  const restored = imported.project.compositions[0]!;
  expect(restored.layers[0]!.element).toMatchObject({
    type: 'text',
    content: 'Editable OGraf Studio',
    strokeWidth: 32,
  });
  expect(
    restored.dataFields.filter((field) => field.generatedShaderParameter?.paintSlot === 'stroke'),
  ).toHaveLength(3);
  expect(restored.dataFields).toHaveLength(6);
  const fillIds = restored.dataFields
    .filter((field) => field.generatedShaderParameter?.paintSlot === 'fill')
    .map((field) => field.id);
  const text = restored.layers[0]!.element;
  if (text.type !== 'text') throw new Error('Expected native text');
  delete text.strokePaint;
  syncCompositionShaderParameterFields(restored);
  expect(restored.dataFields.map((field) => field.id)).toEqual(fillIds);
  expect(getElementShaderPaint(text)).toBeDefined();
});

it('preserves generated pragma field ownership through compiled package import and source removal', async () => {
  const project = createProject();
  const composition = project.compositions[0]!;
  const shader = createLayerOfKind('shader');
  const shaderPaint = getElementShaderPaint(shader.element)!;
  shaderPaint.fragmentSource = `#pragma ograf gain slider min(0.0) max(1.0) step(0.1)
const float gain = 0.5;
void mainImage(out vec4 c, in vec2 p) { c = vec4(vec3(gain), 1.0); }`;
  shader.keyframes = [createLayerKeyframe(0, defaultTransformFor('shader'))];
  composition.layers = [shader];
  const descriptor = compileDescriptor(composition);
  const manifest = assembleManifest(project, composition, descriptor);
  const imported = await importOgrafData(
    'pragma.ograf.zip',
    await packageBytes({
      [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
      'main.js': generateMainJs(descriptor, ''),
    }),
  );
  const restored = imported.project.compositions[0]!;
  expect(restored.dataFields).toHaveLength(1);
  expect(restored.dataFields[0]!.generatedShaderParameter).toMatchObject({
    layerId: shader.id,
    name: 'gain',
  });
  expect(restored.layers[0]!.bindings).toHaveLength(1);
  const element = getElementShaderPaint(restored.layers[0]!.element)!;
  if (element.type !== 'shader') throw new Error('Expected imported shader');
  element.fragmentSource = element.fragmentSource.replace(/^#pragma[^\n]*\n/, '');
  syncCompositionShaderParameterFields(restored);
  expect(restored.dataFields).toHaveLength(0);
  expect(restored.layers[0]!.bindings).toHaveLength(0);
});

it('round-trips a light controller even when no geometry instance is exported', async () => {
  const project = createProject(),
    c = project.compositions[0]!;
  const p = setTilingPattern(c, { lighting: { cycleFrames: 1200, intensity: 0.6, phase: 0.25 } });
  const layer = createLayerOfKind('rectangle');
  layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('rectangle'))];
  layer.loop = createLayerLoopClip({ durationFrames: 100 });
  c.layers.push(layer);
  setLayerLighting(c, layer.id, {
    patternId: p.id,
    role: 'glow',
    phaseOffset: 0.2,
    gain: 0.7,
    cyclesPerLoop: 3,
  });
  const descriptor = compileDescriptor(c),
    manifest = assembleManifest(project, c, descriptor);
  const imported = await importOgrafData(
    'lighting.ograf.zip',
    await packageBytes({
      [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
      'main.js': generateMainJs(descriptor, ''),
    }),
  );
  const recovered = imported.project.compositions[0]!;
  expect(recovered.patterns).toEqual([p]);
  expect(recovered.layers[0]!.lighting).toEqual(layer.lighting);
  expect(recovered.layers[0]!.loop).toEqual(layer.loop);
  expect(recovered.layers[0]!.lighting).not.toHaveProperty('definition');
});

function editableFixture() {
  const project = createProject({
    name: 'Imported News Graphic',
    description: 'Round-trip fixture',
    version: '2.3.4',
    author: { name: 'Fixture Author' },
  });
  const composition = project.compositions[0]!;
  composition.width = 1280;
  composition.height = 720;
  composition.frameRate = 50;
  const text = createLayerOfKind('text');
  if (text.element.type !== 'text') throw new Error('Expected text layer.');
  text.element.content = 'Breaking News';
  text.blendMode = 'screen';
  const pose = defaultTransformFor('text');
  text.keyframes = [
    createLayerKeyframe(0, { ...pose, opacity: 0 }),
    createLayerKeyframe(12, { ...pose, opacity: 1 }),
    createLayerKeyframe(24, { ...pose, x: 600, opacity: 0 }),
  ];
  const field = createFieldDefinition('text', {
    key: 'headline',
    label: 'Headline',
    defaultValue: 'Breaking News',
    required: true,
  });
  text.bindings = [{ fieldId: field.id, targetProperty: 'content' }];

  const image = createLayerOfKind('image');
  if (image.element.type !== 'image') throw new Error('Expected image layer.');
  image.element.src =
    'data:image/svg+xml;base64,' +
    btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="red"/></svg>',
    );
  const imagePose = defaultTransformFor('image');
  image.keyframes = [
    createLayerKeyframe(0, imagePose),
    createLayerKeyframe(24, { ...imagePose, rotation: 20 }),
  ];

  composition.layers = [text, image];
  composition.dataFields = [field];
  composition.customActions = [
    createCustomActionDefinition({
      actionId: 'flash',
      name: 'Flash',
      description: 'Flash the headline',
    }),
  ];
  return { project, composition };
}

describe('best-effort OGraf import', () => {
  it('restores editable shader source and controls from a compiled package without source data', async () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const layer = createLayerOfKind('shader');
    const paint = getElementShaderPaint(layer.element)!;
    paint.fragmentSource = `// Preserve GLSL comments, braces { }, quotes " and newlines.
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  fragColor = vec4(uv, 0.5 + 0.5 * sin(iTime), 1.0);
}`;
    paint.speed = 0.75;
    paint.resolutionScale = 0.5;
    layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('shader'))];
    composition.layers = [layer];
    const descriptor = compileDescriptor(composition);
    const manifest = assembleManifest(project, composition, descriptor);
    const imported = await importOgrafData(
      'shader.ograf.zip',
      await packageBytes({
        [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
        'main.js': generateMainJs(descriptor, ''),
      }),
    );

    expect(imported.mode).toBe('compiled-descriptor');
    expect(
      imported.warnings.filter((warning) => /unsupported|shader|validation/i.test(warning)),
    ).toEqual([]);
    expect(imported.project.compositions[0]!.layers).toHaveLength(1);
    expect(imported.project.compositions[0]!.layers[0]!.element).toEqual(layer.element);
    expect(compileDescriptor(imported.project.compositions[0]!).layers[0]!.element).toEqual(
      descriptor.layers[0]!.element,
    );
  });

  it('restores one shared editable pattern from linked compiled instances', async () => {
    const project = createProject(),
      composition = project.compositions[0]!;
    const pattern = createTilingPattern();
    composition.patterns.push(pattern);
    addTilingPatternLayer(composition, pattern.id);
    addTilingPatternLayer(composition, pattern.id);
    const descriptor = compileDescriptor(composition),
      manifest = assembleManifest(project, composition, descriptor);
    const imported = await importOgrafData(
      'tiled.ograf.zip',
      await packageBytes({
        [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
        'main.js': generateMainJs(descriptor, ''),
      }),
    );
    expect(imported.project.compositions[0]!.patterns).toEqual([pattern]);
    for (const layer of imported.project.compositions[0]!.layers) {
      expect(layer.element).toMatchObject({ type: 'pattern', patternId: pattern.id });
      expect(layer.element).not.toHaveProperty('definition');
    }
  });
  it('round-trips gradient paths, fill-rule holes and source-only alpha masks', async () => {
    const project = createProject(),
      composition = project.compositions[0]!;
    const source = createLayerOfKind('path'),
      target = createLayerOfKind('text');
    if (source.element.type !== 'path') throw Error('Expected path');
    source.element.fill = {
      type: 'linear',
      angle: 90,
      stops: [
        { offset: 0, color: '#000', opacity: 0 },
        { offset: 1, color: '#fff', opacity: 1 },
      ],
    };
    source.element.fillRule = 'evenodd';
    source.isMaskOnly = true;
    target.mask = { sourceLayerId: source.id, mode: 'alpha', inverted: true };
    for (const layer of [source, target])
      layer.keyframes = [0, 12, 24].map((frame) =>
        createLayerKeyframe(frame, defaultTransformFor(layer.element.type)),
      );
    composition.layers = [source, target];
    const descriptor = compileDescriptor(composition),
      manifest = assembleManifest(project, composition, descriptor);
    const imported = await importOgrafData(
      'masked.ograf.zip',
      await packageBytes({
        [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
        'main.js': generateMainJs(descriptor, ''),
      }),
    );
    const layers = imported.project.compositions[0]!.layers;
    expect(layers[0]!.element).toMatchObject({
      type: 'path',
      fill: source.element.fill,
      fillRule: 'evenodd',
    });
    expect(layers[0]!.isMaskOnly).toBe(true);
    expect(layers[1]!.mask).toEqual(target.mask);
  });
  it('reconstructs editable layers, lifecycle, schema, actions, and embedded image data', async () => {
    const { project, composition } = editableFixture();
    const descriptor = compileDescriptor(composition);
    const legacyText = descriptor.layers[0]!.element as unknown as Record<string, unknown>;
    delete legacyText.strokeColor;
    delete legacyText.strokeWidth;
    delete descriptor.layers[0]!.animationTracks.strokeWidth;
    const manifest = assembleManifest(project, composition, descriptor);
    const zip = await packageBytes({
      [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
      'main.js': generateMainJs(descriptor, ''),
    });

    const imported = await importOgrafData('fixture.ograf.zip', zip);

    expect(imported.mode).toBe('compiled-descriptor');
    expect(imported.project).toMatchObject({
      id: project.id,
      name: project.name,
      description: project.description,
      version: project.version,
      author: project.author,
    });
    const result = imported.project.compositions[0]!;
    expect(result).toMatchObject({ width: 1280, height: 720, frameRate: 50 });
    expect(result.layers).toHaveLength(2);
    expect(result.layers[0]!.blendMode).toBe('screen');
    expect(result.layers[0]!.element).toMatchObject({
      type: 'text',
      strokeColor: 'transparent',
      strokeWidth: 0,
    });
    expect(result.layers[0]?.keyframes.map((key) => key.frame)).toEqual([0, 12, 24]);
    expect(result.dataFields).toHaveLength(1);
    expect(result.layers[0]?.bindings[0]?.fieldId).toBe(result.dataFields[0]?.id);
    expect(result.customActions[0]).toMatchObject({ actionId: 'flash', name: 'Flash' });
    expect(result.assets).toHaveLength(1);
    expect(result.layers[1]?.element).toMatchObject({
      type: 'image',
      src: expect.stringMatching(/^asset:/),
    });
  });

  it('round-trips recursive GDD fields and editor-generated runtime collections', async () => {
    const project = createProject({ name: 'Leaderboard' });
    const composition = project.compositions[0]!;
    const field = createFieldDefinition('array', {
      key: 'leaderboard',
      constraints: { minItems: 0, maxItems: 4 },
      items: createFieldDefinition('object', {
        key: 'item',
        additionalProperties: true,
        properties: [createFieldDefinition('text', { key: 'name', required: true })],
        defaultValue: { name: '' },
      }),
      defaultValue: [{ name: 'Ada' }],
    });
    const plate = createLayerOfKind('rectangle');
    const label = createLayerOfKind('text');
    plate.groupId = 'row';
    label.groupId = 'row';
    label.bindings = [{ fieldId: field.id, targetProperty: 'content', sourcePath: ['name'] }];
    const pose = defaultTransformFor('text');
    plate.keyframes = [createLayerKeyframe(0, defaultTransformFor('rectangle'))];
    label.keyframes = [createLayerKeyframe(0, pose)];
    composition.layers = [plate, label];
    composition.dataFields = [field];
    composition.runtimeCollections = [
      {
        id: 'leaderboard-rows',
        name: 'Leaderboard rows',
        fieldId: field.id,
        prototypeLayerIds: [plate.id, label.id],
        offsetPerItem: { x: 0, y: 72 },
        capacity: 4,
        overflow: 'truncate',
      },
    ];
    const descriptor = compileDescriptor(composition);
    const manifest = assembleManifest(project, composition, descriptor);
    const zip = await packageBytes({
      [`${manifest.id}.ograf.json`]: JSON.stringify(manifest),
      'main.js': generateMainJs(descriptor, ''),
    });

    const imported = await importOgrafData('leaderboard.ograf.zip', zip);
    const result = imported.project.compositions[0]!;
    expect(result.dataFields[0]).toMatchObject({
      key: 'leaderboard',
      type: 'array',
      constraints: { maxItems: 4 },
      items: {
        type: 'object',
        additionalProperties: true,
        properties: [{ key: 'name', type: 'text' }],
      },
    });
    expect(result.layers).toHaveLength(2);
    expect(result.layers[1]!.bindings[0]!.sourcePath).toEqual(['name']);
    expect(result.runtimeCollections[0]).toMatchObject({
      id: 'leaderboard-rows',
      prototypeLayerIds: [plate.id, label.id],
      offsetPerItem: { x: 0, y: 72 },
      capacity: 4,
      overflow: 'truncate',
    });
  });

  it('retains fixed groups and independently dynamic nested objects on manifest-only import', async () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const manifest = assembleManifest(project, composition, compileDescriptor(composition));
    const team = {
      type: 'object',
      title: 'Home team',
      additionalProperties: false,
      properties: {
        name: { type: 'string', title: 'Name', default: 'Home' },
        players: {
          type: 'array',
          minItems: 0,
          maxItems: 11,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              stats: { type: 'object', properties: {}, additionalProperties: true },
            },
          },
        },
      },
    };
    const zip = await packageBytes({
      'team.ograf.json': JSON.stringify({
        ...manifest,
        schema: { type: 'object', properties: { team } },
      }),
    });
    const imported = await importOgrafData('team.ograf.zip', zip);
    expect(imported.mode).toBe('manifest-only');
    const result = imported.project.compositions[0]!;
    const group = result.dataFields[0]!;
    expect(group.additionalProperties).toBe(false);
    const players = group.properties.find((property) => property.key === 'players')!;
    expect(players).not.toHaveProperty('additionalProperties');
    expect(players.items?.additionalProperties).toBe(false);
    expect(players.items?.properties[0]?.additionalProperties).toBe(true);
    expect(compileDataSchema(result).properties.team).toMatchObject(team);
  });

  it('imports manifest metadata, constraints, lifecycle hints, and schema without executing opaque JS', async () => {
    const manifest: OGrafManifest = {
      $schema: OGRAF_MANIFEST_SCHEMA_URL,
      id: 'third-party',
      name: 'Third Party Graphic',
      main: 'runtime.js',
      supportsRealTime: true,
      supportsNonRealTime: false,
      stepCount: 2,
      renderRequirements: [
        {
          resolution: { width: { exact: 3840 }, height: { ideal: 2160 } },
          frameRate: { exact: 59.94 },
        },
      ],
      schema: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', title: 'Title', default: 'Hello' },
          logo: { type: 'string', title: 'Logo URL', format: 'uri' },
          count: { type: 'integer', title: 'Count', default: 3 },
          theme: {
            type: 'string',
            title: 'Theme',
            description: 'Operator theme.',
            gddType: 'select',
            enum: ['news', 'sport'],
            gddOptions: { labels: { news: 'News', sport: 'Sport' } },
            default: 'news',
            maxLength: 12,
          },
          regions: {
            type: 'array',
            title: 'Regions',
            gddType: 'select-multiple',
            items: { type: 'string', enum: ['eu', 'na'] },
            gddOptions: { labels: { eu: 'Europe', na: 'North America' } },
            default: ['eu'],
          },
        },
      },
    };
    const zip = await packageBytes({
      'graphic.ograf.json': JSON.stringify(manifest),
      'runtime.js': 'export default class ThirdPartyGraphic extends HTMLElement {}',
    });

    const imported = await importOgrafData('third-party.ograf.zip', zip);

    expect(imported.mode).toBe('manifest-only');
    expect(imported.project.name).toBe('Third Party Graphic');
    const composition = imported.project.compositions[0]!;
    expect(composition).toMatchObject({ width: 3840, height: 2160, frameRate: 59.94 });
    expect(composition.layers).toEqual([]);
    expect(composition.keyframes.map((keyframe) => keyframe.role)).toEqual([
      'start',
      'step',
      'step',
      'end',
    ]);
    expect(composition.dataFields.map((field) => [field.key, field.type, field.required])).toEqual([
      ['title', 'text', true],
      ['logo', 'image-url', false],
      ['count', 'integer', false],
      ['theme', 'select', false],
      ['regions', 'select-multiple', false],
    ]);
    expect(composition.dataFields.find((field) => field.key === 'theme')).toMatchObject({
      description: 'Operator theme.',
      options: [
        { value: 'news', label: 'News' },
        { value: 'sport', label: 'Sport' },
      ],
      constraints: { maxLength: 12 },
    });
    expect(imported.warnings.join(' ')).toMatch(/opaque JavaScript visual layers/i);
  });

  it('prefers embedded editable source when a package includes it', async () => {
    const { project } = editableFixture();
    const manifest: OGrafManifest = {
      $schema: OGRAF_MANIFEST_SCHEMA_URL,
      id: project.id,
      name: project.name,
      main: 'main.js',
      supportsRealTime: true,
      supportsNonRealTime: true,
    };
    const zip = await packageBytes({
      'graphic.ograf.json': JSON.stringify(manifest),
      'main.js': 'export default class Graphic {}',
      'source.ogs': JSON.stringify(project),
    });

    const imported = await importOgrafData('with-source.ograf.zip', zip);

    expect(imported.mode).toBe('embedded-project');
    expect(imported.project).toEqual(project);
  });

  it('rejects ambiguous packages with multiple manifests', async () => {
    const base = {
      $schema: OGRAF_MANIFEST_SCHEMA_URL,
      id: 'one',
      name: 'One',
      main: 'main.js',
      supportsRealTime: true,
      supportsNonRealTime: false,
    };
    const zip = await packageBytes({
      'one.ograf.json': JSON.stringify(base),
      'two.ograf.json': JSON.stringify({ ...base, id: 'two', name: 'Two' }),
      'main.js': '',
    });

    await expect(importOgrafData('ambiguous.zip', zip)).rejects.toThrow(
      /multiple OGraf manifests/i,
    );
  });
});
