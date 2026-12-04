import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assetReference,
  createAsset,
  createComposition,
  createFieldDefinition,
  createImageLayer,
  createLayerKeyframe,
  createLayerOfKind,
  createLayerVisualRule,
  createMediaPaint,
  createMediaCue,
  createProject,
  defaultTransformFor,
} from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor } from '@ograf-editor/ograf-types';
import { compileDescriptor } from './compileDescriptor';
import {
  buildExportArtifactsWithRuntime,
  EXPORTED_RESOURCE_URLS_KEY,
  generateMainJs,
} from './buildExportArtifacts';

const runtime = `class GraphicElement { load(params) { return params; } updateAction(params) { return params; } setActionsSchedule(params) { return params; } }`;
const paths = ['assets/icon.svg', 'frames/second.png', 'fonts/test.woff2'];
function descriptor() {
  const composition = createComposition({ layers: [createImageLayer()] });
  const compiled = compileDescriptor(composition);
  const image = compiled.layers[0]!;
  if (image.element.type !== 'image') throw new Error('Expected image');
  image.element.src = paths[0]!;
  image.bindings = [{ dataKey: 'image', targetProperty: 'src' }];
  compiled.layers.push({
    ...structuredClone(image),
    id: 'sequence',
    bindings: [],
    element: { type: 'image-sequence', frames: [paths[0]!, paths[1]!], fps: 25, loop: true },
  });
  compiled.fonts = [{ family: 'Test', source: paths[2]!, mimeType: 'font/woff2' }];
  compiled.collections = [
    {
      id: 'collection',
      name: 'Items',
      dataKey: 'items',
      capacity: 2,
      overflow: 'truncate',
      offsetPerItem: { x: 0, y: 0 },
      itemKeyPath: [],
      sortPath: [],
      sortDirection: 'none',
      pageSize: 0,
      page: 0,
      prototypeLayers: [
        {
          ...structuredClone(image),
          id: 'prototype',
          bindings: [{ dataKey: 'items', sourcePath: ['icon'], targetProperty: 'src' }],
        },
      ],
    },
  ];
  return compiled;
}
function evaluate(
  moduleUrl: string,
  compiled = descriptor(),
  resourcePaths: readonly string[] = paths,
) {
  const source = generateMainJs(compiled, runtime, resourcePaths)
    .replaceAll('import.meta.url', JSON.stringify(moduleUrl))
    .replace('export default ExportedGraphic;', 'return ExportedGraphic;');
  return new Function(source)() as {
    new (): {
      load(params: { data: Record<string, unknown> }): { data: Record<string, unknown> };
      updateAction(params: { data: Record<string, unknown> }): { data: Record<string, unknown> };
      setActionsSchedule(params: unknown): {
        schedule: Array<{ action: { params: { data: Record<string, unknown> } } }>;
      };
    };
    descriptor: CompiledGraphicDescriptor;
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('exported package resource resolution', () => {
  it('preserves opted-in image names and rebases the first saved match in HTTP and blob packages', () => {
    const name = 'Shared.png';
    const firstUri = 'data:image/png;base64,YQ==';
    const first = createAsset({
      id: 'first-image',
      name,
      originalFileName: '__proto__',
      mimeType: 'image/png',
      dataUri: firstUri,
    });
    const second = createAsset({
      id: 'second-image',
      name,
      packagePath: name,
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,Yg==',
    });
    const namedField = createFieldDefinition('image-url', { key: 'logo', defaultValue: name });
    const legacyField = createFieldDefinition('image-url', { key: 'legacy', defaultValue: name });
    const namedImage = createImageLayer();
    const legacyImage = createImageLayer();
    for (const layer of [namedImage, legacyImage]) {
      if (layer.element.type !== 'image') throw new Error('Expected image');
      layer.element.src = assetReference(second.id);
      layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('image'))];
    }
    namedImage.bindings = [
      {
        fieldId: namedField.id,
        targetProperty: 'src',
        imageLookup: 'embedded-name',
      },
    ];
    legacyImage.bindings = [{ fieldId: legacyField.id, targetProperty: 'src' }];
    namedImage.visualRules = [
      createLayerVisualRule({
        trigger: 'click',
        actions: [
          { type: 'property', targetProperty: 'src', value: name, imageLookup: 'embedded-name' },
        ],
      }),
    ];
    const composition = createComposition({
      layers: [namedImage, legacyImage],
      assets: [first, second],
      dataFields: [namedField, legacyField],
    });
    const project = createProject({
      compositions: [composition],
      mainCompositionId: composition.id,
    });

    const compiled = compileDescriptor(composition);
    expect(compiled.imageNameSources).toEqual({ [name]: firstUri, ['__proto__']: firstUri });
    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.errors).toEqual([]);
    expect(artifacts.resources.filter(({ data }) => data === 'YQ==')).toHaveLength(1);
    expect(artifacts.manifest.schema).toMatchObject({ properties: { logo: { default: name } } });

    const firstPath = 'assets/first-image.png';
    const paths = artifacts.resources.map(({ path }) => path);
    const blobModule = 'blob:https://renderer.example/main';
    const firstBlob = 'blob:https://renderer.example/first-image';
    const secondBlob = 'blob:https://renderer.example/second-image';
    vi.stubGlobal(EXPORTED_RESOURCE_URLS_KEY, {
      [blobModule]: { [firstPath]: firstBlob, [name]: secondBlob },
    });
    for (const [moduleUrl, pickedUrl, legacyUrl] of [
      [
        'https://renderer.example/main.js',
        `https://renderer.example/${firstPath}`,
        `https://renderer.example/${name}`,
      ],
      [blobModule, firstBlob, secondBlob],
    ] as const) {
      const Graphic = evaluate(moduleUrl, artifacts.descriptor, paths);
      expect(Graphic.descriptor.imageNameSources).toEqual({
        [name]: pickedUrl,
        ['__proto__']: pickedUrl,
      });
      expect(Graphic.descriptor.layers[0]!.visualRules?.[0]?.actions[0]).toMatchObject({
        value: name,
        imageLookup: 'embedded-name',
      });
      expect(new Graphic().load({ data: { logo: name, legacy: name } }).data).toEqual({
        logo: name,
        legacy: legacyUrl,
      });
    }
  });

  it('resolves authored and inline PNG rule sources in Preview, HTTP and blob packages', () => {
    const image = createImageLayer();
    image.keyframes = [createLayerKeyframe(0, defaultTransformFor('image'))];
    const reference = assetReference('embedded-0');
    const portrait = 'data:image/png;base64,Yg==';
    if (image.element.type !== 'image') throw new Error('Expected image');
    image.element.src = reference;
    const embedded = 'data:image/png;base64,YQ==';
    const unusual = 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E';
    const remote = 'https://cdn.example/current.png';
    image.visualRules = [
      createLayerVisualRule({
        trigger: 'click',
        actions: [reference, embedded, unusual, remote].map((value) => ({
          type: 'property' as const,
          targetProperty: 'src',
          value,
        })),
      }),
    ];
    const composition = createComposition({
      layers: [image],
      assets: [
        createAsset({
          id: 'embedded-0',
          mimeType: 'image/png',
          dataUri: portrait,
        }),
      ],
    });
    const project = createProject({
      compositions: [composition],
      mainCompositionId: composition.id,
    });
    const values = (compiled: CompiledGraphicDescriptor) =>
      compiled.layers[0]!.visualRules![0]!.actions.map(
        (action) => 'value' in action && action.value,
      );
    expect(values(compileDescriptor(composition))).toEqual([portrait, embedded, unusual, remote]);
    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.errors).toEqual([]);
    expect(artifacts.mainJs).not.toContain(reference);
    expect(artifacts.mainJs).not.toContain(embedded);
    expect(artifacts.resources.filter((resource) => resource.data === 'Yg==')).toHaveLength(1);
    expect(artifacts.resources).toEqual(
      expect.arrayContaining([
        { path: 'assets/embedded-0.png', data: 'Yg==', mimeType: 'image/png', base64: true },
        { path: 'assets/embedded-1.png', data: 'YQ==', mimeType: 'image/png', base64: true },
      ]),
    );
    const files = artifacts.resources.map((resource) => resource.path);
    expect(
      values(evaluate('https://renderer.example/main.js', artifacts.descriptor, files).descriptor),
    ).toEqual([
      'https://renderer.example/assets/embedded-0.png',
      'https://renderer.example/assets/embedded-1.png',
      unusual,
      remote,
    ]);
    const blobModule = 'blob:https://renderer.example/rules';
    const blobImage = 'blob:https://renderer.example/rule-image';
    const blobPortrait = 'blob:https://renderer.example/portrait';
    vi.stubGlobal(EXPORTED_RESOURCE_URLS_KEY, {
      [blobModule]: { 'assets/embedded-0.png': blobPortrait, 'assets/embedded-1.png': blobImage },
    });
    expect(values(evaluate(blobModule, artifacts.descriptor, files).descriptor)).toEqual([
      blobPortrait,
      blobImage,
      unusual,
      remote,
    ]);
    expect(image.visualRules[0]!.actions[0]).toMatchObject({ value: reference });
  });

  it('retains PR8 resolution for every relative font path without depending on resource enumeration', () => {
    vi.stubGlobal('document', { baseURI: 'https://wrong.example/editor/' });
    const compiled = descriptor();
    compiled.fonts = [
      'fonts/Unlisted.ttf',
      '../shared/Other.woff2',
      '/fonts/Root.otf',
      '//cdn.example/Protocol.woff2',
      'https://cdn.example/Absolute.woff2',
      'data:font/woff2;base64,d09GMg==',
      'blob:https://editor.example/existing-font',
    ].map((source) => ({ family: 'Custom', source, mimeType: 'font/woff2' }));
    const Graphic = evaluate('https://renderer.example/packages/graphic/main.js', compiled, []);
    expect(Graphic.descriptor.fonts?.map((font) => font.source)).toEqual([
      'https://renderer.example/packages/graphic/fonts/Unlisted.ttf',
      'https://renderer.example/packages/shared/Other.woff2',
      'https://renderer.example/fonts/Root.otf',
      'https://cdn.example/Protocol.woff2',
      'https://cdn.example/Absolute.woff2',
      'data:font/woff2;base64,d09GMg==',
      'blob:https://editor.example/existing-font',
    ]);
  });

  it('uses the exact blob resource map for custom font paths and fails when their bytes are absent', () => {
    const compiled = descriptor();
    compiled.layers = [];
    compiled.collections = [];
    compiled.fonts = [{ family: 'Custom', source: 'fonts/Brand.ttf', mimeType: 'font/ttf' }];
    const moduleUrl = 'blob:https://editor.example/font-module';
    expect(() => evaluate(moduleUrl, compiled, [])).toThrow('fonts/Brand.ttf');
    vi.stubGlobal(EXPORTED_RESOURCE_URLS_KEY, {
      [moduleUrl]: { 'fonts/Brand.ttf': 'blob:https://editor.example/exact-font-bytes' },
    });
    expect(evaluate(moduleUrl, compiled, []).descriptor.fonts?.[0]?.source).toBe(
      'blob:https://editor.example/exact-font-bytes',
    );
  });

  it('resolves image, sequence, collection and custom font paths against the module URL', () => {
    vi.stubGlobal('document', { baseURI: 'https://wrong.example/editor/' });
    const Graphic = evaluate('https://renderer.example/packages/graphic/main.js');
    const compiled = Graphic.descriptor;
    expect(compiled.layers[0]!.element).toMatchObject({
      src: 'https://renderer.example/packages/graphic/assets/icon.svg',
    });
    expect(compiled.layers[1]!.element).toMatchObject({
      frames: [
        'https://renderer.example/packages/graphic/assets/icon.svg',
        'https://renderer.example/packages/graphic/frames/second.png',
      ],
    });
    expect(compiled.collections![0]!.prototypeLayers[0]!.element).toMatchObject({
      src: 'https://renderer.example/packages/graphic/assets/icon.svg',
    });
    expect(compiled.fonts![0]!.source).toBe(
      'https://renderer.example/packages/graphic/fonts/test.woff2',
    );
  });

  it('normalizes only image-bound data and schedules without changing text or caller data', () => {
    const Graphic = evaluate('https://renderer.example/package/main.js');
    const graphic = new Graphic();
    const data = {
      image: 'assets/icon.svg',
      headline: 'assets/icon.svg',
      items: [{ icon: 'frames/second.png', caption: 'frames/second.png' }],
    };
    const expected = {
      image: 'https://renderer.example/package/assets/icon.svg',
      headline: 'assets/icon.svg',
      items: [
        {
          icon: 'https://renderer.example/package/frames/second.png',
          caption: 'frames/second.png',
        },
      ],
    };
    expect(graphic.load({ data }).data).toEqual(expected);
    expect(graphic.updateAction({ data }).data).toEqual(expected);
    expect(
      graphic.setActionsSchedule({
        schedule: [{ timestamp: 100, action: { type: 'updateAction', params: { data } } }],
      }).schedule[0]!.action.params.data,
    ).toEqual(expected);
    expect(data.image).toBe('assets/icon.svg');
    expect(data.items[0]!.icon).toBe('frames/second.png');
  });

  it('requires an explicit per-module exact-resource map when imported from a blob', () => {
    const moduleUrl = 'blob:https://editor.example/cert-module';
    expect(() => evaluate(moduleUrl)).toThrow('Packaged resource is unavailable');
    vi.stubGlobal(EXPORTED_RESOURCE_URLS_KEY, {
      [moduleUrl]: Object.fromEntries(
        paths.map((path, index) => [path, `blob:https://editor.example/resource-${index}`]),
      ),
    });
    const Graphic = evaluate(moduleUrl);
    expect(Graphic.descriptor.layers[0]!.element).toMatchObject({
      src: 'blob:https://editor.example/resource-0',
    });
    expect(new Graphic().updateAction({ data: { image: 'assets/icon.svg' } }).data.image).toBe(
      'blob:https://editor.example/resource-0',
    );
  });

  it('packages percent-encoded SVG as decoded UTF-8 bytes with its MIME type at a custom path', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>ö</title></svg>';
    const asset = createAsset({
      name: 'SVG',
      mimeType: 'image/svg+xml',
      dataUri: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      packagePath: 'artwork/custom.resource',
    });
    composition.assets.push(asset);
    const image = createImageLayer();
    if (image.element.type !== 'image') throw new Error('Expected image');
    image.element.src = `asset:${asset.id}`;
    composition.layers.push(image);
    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.resources).toContainEqual({
      path: 'artwork/custom.resource',
      data: svg,
      base64: false,
      mimeType: 'image/svg+xml',
    });
    expect(artifacts.mainJs).toContain('artwork/custom.resource');
  });

  it('packages media paint clips once and resolves them relative to normal and blob modules', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const clip = createAsset({
      id: 'clip',
      name: 'Clip',
      kind: 'media',
      mimeType: 'video/mp4',
      dataUri: 'data:video/mp4;base64,AAAA',
    });
    composition.assets.push(clip);
    const layer = createLayerOfKind('rectangle');
    if (!('fill' in layer.element)) throw new Error('Expected fill');
    layer.element.fill = createMediaPaint({ source: { kind: 'clip', src: `asset:${clip.id}` } });
    composition.layers.push(layer);
    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.resources).toContainEqual({
      path: 'assets/clip.mp4',
      data: 'AAAA',
      base64: true,
      mimeType: 'video/mp4',
    });
    const compiled = compileDescriptor(composition);
    const mediaFill = compiled.layers[0]!.element;
    expect('fill' in mediaFill && mediaFill.fill).toMatchObject({
      source: { kind: 'clip', src: 'data:video/mp4;base64,AAAA' },
    });
    const packaged = structuredClone(compiled);
    const packagedElement = packaged.layers[0]!.element;
    if (
      !('fill' in packagedElement) ||
      !packagedElement.fill ||
      typeof packagedElement.fill !== 'object'
    )
      throw new Error('Expected media fill');
    (packagedElement.fill as ReturnType<typeof createMediaPaint>).source = {
      kind: 'clip',
      src: 'assets/clip.mp4',
    };
    const Graphic = evaluate('https://renderer.example/package/main.js', packaged, [
      'assets/clip.mp4',
    ]);
    expect(Graphic.descriptor.layers[0]!.element).toMatchObject({
      fill: {
        type: 'media',
        source: { kind: 'clip', src: 'https://renderer.example/package/assets/clip.mp4' },
      },
    });
  });

  it('packages first-class audio and resolves its runtime source', () => {
    const project = createProject({ supportsNonRealTime: false });
    const composition = project.compositions[0]!;
    const audioAsset = createAsset({
      id: 'theme',
      name: 'Theme',
      kind: 'audio',
      mimeType: 'audio/mpeg',
      dataUri: 'data:audio/mpeg;base64,AAAA',
    });
    const layer = createLayerOfKind('audio');
    if (layer.element.type !== 'audio') throw new Error('Expected audio');
    layer.element.src = `asset:${audioAsset.id}`;
    layer.element.trimStartMs = 500;
    layer.element.timelineStartMs = 1_000;
    composition.assets.push(audioAsset);
    composition.layers.push(layer);

    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.resources).toContainEqual({
      path: 'assets/theme.mp3',
      data: 'AAAA',
      base64: true,
      mimeType: 'audio/mpeg',
    });
    const compiled = compileDescriptor(composition);
    const packaged = structuredClone(compiled);
    const packagedAudio = packaged.layers[0]!.element;
    if (packagedAudio.type !== 'audio') throw new Error('Expected audio');
    packagedAudio.src = 'assets/theme.mp3';
    const Graphic = evaluate('https://renderer.example/package/main.js', packaged, [
      'assets/theme.mp3',
    ]);
    expect(Graphic.descriptor.layers[0]!.element).toMatchObject({
      type: 'audio',
      src: 'https://renderer.example/package/assets/theme.mp3',
      trimStartMs: 500,
      timelineStartMs: 1_000,
    });
  });

  it('packages Media Cue sources once and resolves them in the exported descriptor', () => {
    const project = createProject({ supportsNonRealTime: false });
    const composition = project.compositions[0]!;
    composition.assets.push(
      createAsset({
        id: 'cue-audio',
        name: 'Cue Audio',
        kind: 'audio',
        mimeType: 'audio/ogg',
        dataUri: 'data:audio/ogg;base64,AAAA',
      }),
    );
    composition.mediaCues.push(
      createMediaCue({
        id: 'cue',
        sources: [
          {
            id: 'source',
            name: 'Audio',
            kind: 'clip',
            mediaType: 'audio',
            src: 'asset:cue-audio',
          },
        ],
        activeSourceId: 'source',
      }),
    );
    const artifacts = buildExportArtifactsWithRuntime(project, composition, runtime);
    expect(artifacts.resources).toContainEqual({
      path: 'assets/cue-audio.ogg',
      data: 'AAAA',
      base64: true,
      mimeType: 'audio/ogg',
    });
    const descriptor = compileDescriptor(composition);
    descriptor.mediaCues![0]!.sources = [
      {
        id: 'source',
        name: 'Audio',
        kind: 'clip',
        mediaType: 'audio',
        src: 'assets/cue-audio.ogg',
      },
    ];
    const Graphic = evaluate('https://renderer.example/package/main.js', descriptor, [
      'assets/cue-audio.ogg',
    ]);
    expect(Graphic.descriptor.mediaCues?.[0]?.sources[0]).toMatchObject({
      src: 'https://renderer.example/package/assets/cue-audio.ogg',
    });
  });
});
