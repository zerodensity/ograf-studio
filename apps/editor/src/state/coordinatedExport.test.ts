import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getExportProfile, getOfflinePreviewFileName } from '@ograf-editor/codegen';
import {
  createLayerOfKind,
  createLayerKeyframe,
  createMediaPaint,
  defaultTransformFor,
} from '@ograf-editor/scene-model';
import { createTransitionLogicNewsExample } from '../examples/transitionLogicNews';

const mocks = vi.hoisted(() => ({ certify: vi.fn(), thumbnail: vi.fn(), capture: vi.fn() }));
vi.mock('./ografCompatibility', () => ({ certifyExportArtifacts: mocks.certify }));
// This assembly test isolates browser thumbnail rendering, not the certification/package gate.
vi.mock('./coordinatedThumbnail', () => ({ createCoordinatedThumbnail: mocks.thumbnail }));
vi.mock('./agentCapture', () => ({ captureAgentPng: mocks.capture }));

import {
  buildCoordinatedProjectSetArtifacts,
  createCertifiedCoordinatedHtml,
  createCertifiedCoordinatedPackage,
} from './coordinatedExport';

describe('coordinated news package assembly', () => {
  const png = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
      'base64',
    ),
  );

  beforeEach(() => {
    mocks.certify.mockReset();
    mocks.certify.mockResolvedValue({ valid: true, errors: [], checks: [] });
    mocks.thumbnail.mockReset();
    mocks.thumbnail.mockResolvedValue(new Blob([png], { type: 'image/png' }));
    mocks.capture.mockReset();
    mocks.capture.mockResolvedValue({ data: Buffer.from(png).toString('base64') });
  });

  it('uses shared texture names for coordinated children without writing labels into them', () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    set.nodosTextureSlotLabels = { TextureInput16: 'Side camera' };
    for (const template of set.templates.slice(0, 2)) {
      const layer = createLayerOfKind('rectangle');
      layer.keyframes = [createLayerKeyframe(0, defaultTransformFor('rectangle'))];
      if (!('fill' in layer.element)) throw new Error('Expected a paint');
      layer.element.fill = createMediaPaint({
        source: { kind: 'live', inputType: 'nodos', tag: 'TextureInput16' },
      });
      template.project.compositions[0]!.layers.push(layer);
    }
    const artifacts = buildCoordinatedProjectSetArtifacts(set, getExportProfile('realtime'));
    expect(artifacts.valid, artifacts.errors.join('\n')).toBe(true);
    expect(artifacts.nodosInputContract).toHaveProperty('inputs', [
      { name: 'slots', type: 'nos.Dict' },
      { name: 'TextureInput16', type: 'nos.sys.vulkan.Texture', displayName: 'Side camera' },
    ]);
    expect(set.templates.every(({ project }) => !project.nodosTextureSlotLabels)).toBe(true);
  });

  it('compiles the news templates and shared scene without mutating the editable set', () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const before = structuredClone(set);
    const artifacts = buildCoordinatedProjectSetArtifacts(set);
    expect(artifacts.errors).toEqual([]);
    expect(artifacts.valid).toBe(true);
    expect(artifacts.manifest.v_ografStudioAuthoringPrompts).toBeUndefined();
    expect(artifacts.transitionDescriptor).toMatchObject({
      width: 1920,
      height: 1080,
      frameRate: 50,
      definition: set.transitionLogic,
    });
    expect(artifacts.transitionDescriptor!.templates.map((template) => template.id)).toEqual(
      set.templates.map((template) => template.id),
    );
    expect(artifacts.transitionDescriptor!.sharedInstances.map((instance) => instance.id)).toEqual(
      set.transitionLogic!.sharedInstances.map((instance) => instance.id),
    );
    expect(artifacts.mainJs).toContain('exportedTransitionDescriptor');
    expect(set).toEqual(before);
  });

  it('exports an independent root layer for every profile and package format', async () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    set.outputLayer = -42;
    for (const template of set.templates) template.project.outputLayer = 100;
    for (const mode of ['realtime', 'non-realtime', 'dual'] as const) {
      const artifacts = buildCoordinatedProjectSetArtifacts(set, getExportProfile(mode));
      expect(artifacts.errors).toEqual([]);
      expect(artifacts.manifest.v_layer).toBe(-42);
      expect(artifacts.transitionDescriptor).not.toHaveProperty('outputLayer');
    }
    const packaged = await createCertifiedCoordinatedPackage(set);
    const zip = await JSZip.loadAsync(await packaged.blob.arrayBuffer());
    expect(
      JSON.parse(await zip.file(packaged.artifacts.manifestFileName)!.async('string')).v_layer,
    ).toBe(-42);
    const html = await createCertifiedCoordinatedHtml(set);
    expect(await html.blob.text()).toContain('"v_layer":-42');
    delete set.outputLayer;
    expect(buildCoordinatedProjectSetArtifacts(set).manifest.v_layer).toBe(0);
    set.outputLayer = 0.5;
    expect(() => buildCoordinatedProjectSetArtifacts(set)).toThrow(/safe integer/);
  });

  it('does not embed authoring-only rundown rows in coordinated artifacts', () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const before = buildCoordinatedProjectSetArtifacts(set);
    const composition = set.templates[0]!.project.compositions[0]!;
    composition.testRundowns = [
      {
        id: 'private',
        name: 'Private rehearsal',
        rows: [
          { id: 'row', values: { [composition.dataFields[0]!.id]: 'PRIVATE-ROW-DO-NOT-EXPORT' } },
        ],
      },
    ];
    const after = buildCoordinatedProjectSetArtifacts(set);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain('PRIVATE-ROW-DO-NOT-EXPORT');
  });

  it('packs only the certified files and embeds prompt metadata in separate HTML', async () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const first = set.templates[0]!;
    const second = set.templates[1]!;
    const firstPrompts = [
      { id: 'first', text: 'Create the headline lower third.' },
      { id: 'follow-up', text: 'Leave space for İstanbul.\nAnimate the underline.' },
    ];
    const secondPrompts = [{ id: 'first', text: 'Build the separate ticker.' }];
    first.project.authoringPrompts = firstPrompts;
    second.project.authoringPrompts = secondPrompts;
    const packaged = await createCertifiedCoordinatedPackage(set);
    expect(mocks.thumbnail).toHaveBeenCalledTimes(1);
    expect(mocks.certify).toHaveBeenCalledExactlyOnceWith(packaged.artifacts, undefined);
    const thumbnailPath = packaged.artifacts.manifest.thumbnails![0]!.file;
    expect(packaged.artifacts.resources).toContainEqual({
      path: thumbnailPath,
      data: Buffer.from(png).toString('base64'),
      base64: true,
    });
    const zip = await JSZip.loadAsync(await packaged.blob.arrayBuffer());
    const files = Object.values(zip.files)
      .filter((file) => !file.dir)
      .map((file) => file.name);
    expect(files.sort()).toEqual(
      [
        packaged.artifacts.manifestFileName,
        'main.js',
        ...packaged.artifacts.resources.map((resource) => resource.path),
      ].sort(),
    );
    expect(await zip.file('main.js')!.async('string')).toBe(packaged.artifacts.mainJs);
    expect(zip.file(getOfflinePreviewFileName(packaged.artifacts))).toBeNull();
    const childPaths = packaged.artifacts.manifest.v_ografDockThumbnails!;
    expect(Object.keys(childPaths).sort()).toEqual(set.templates.map(({ id }) => id).sort());
    expect(new Set(Object.values(childPaths)).size).toBe(set.templates.length);
    for (const path of Object.values(childPaths)) {
      expect(path).toMatch(/^assets\/dock-thumbnails\/template-[a-f0-9]{64}\.png$/);
      expect(await zip.file(path)!.async('uint8array')).toEqual(png);
    }
    expect(mocks.capture).toHaveBeenCalledTimes(set.templates.length);
    const preview = await createCertifiedCoordinatedHtml(set);
    const html = await preview.blob.text();
    expect(html).toContain('<!doctype html>');
    const payload = html.match(
      /<script type="application\/json" id="ograf-package">([\s\S]*?)<\/script>/,
    );
    expect(JSON.parse(payload![1]!).manifest).toEqual(preview.artifacts.manifest);
    expect(preview.artifacts.manifest.v_ografDockThumbnails).toBeUndefined();
    expect(mocks.capture).toHaveBeenCalledTimes(set.templates.length);
    expect(preview.artifacts.manifest.v_ografStudioAuthoringPrompts).toEqual(
      packaged.artifacts.manifest.v_ografStudioAuthoringPrompts,
    );
    expect(await zip.file(thumbnailPath)!.async('uint8array')).toEqual(png);
    const manifest = JSON.parse(
      await zip.file(packaged.artifacts.manifestFileName)!.async('string'),
    );
    expect(manifest).toEqual(packaged.artifacts.manifest);
    expect(manifest.v_ografStudioAuthoringPrompts).toEqual({
      version: 1,
      templates: [
        {
          templateId: first.id,
          projectId: first.project.id,
          name: first.name,
          prompts: firstPrompts,
        },
        {
          templateId: second.id,
          projectId: second.project.id,
          name: second.name,
          prompts: secondPrompts,
        },
      ],
    });
    expect(packaged.artifacts.mainJs).not.toContain(firstPrompts[0]!.text);
    for (const resource of packaged.artifacts.resources) {
      expect(await zip.file(resource.path)!.async(resource.base64 ? 'base64' : 'string')).toBe(
        resource.data,
      );
    }
    expect(packaged.compatibility.valid).toBe(true);
  });

  it('captures isolated children at their frozen source frames and keeps paths stable across reorder and rename', async () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const first = set.templates[0]!;
    const second = set.templates[1]!;
    first.project.thumbnailFrame = 16;
    second.project.thumbnailFrame = 22;
    const { artifacts } = await createCertifiedCoordinatedPackage(set, undefined, {
      onProgress(stage) {
        if (stage !== 'compilation') return;
        set.templates.reverse();
        first.name = second.name;
        first.project.thumbnailFrame = 30;
      },
    });
    expect(mocks.capture).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        target: 'composition',
        project: expect.objectContaining({ id: first.project.id }),
        frame: 16,
        maxDimension: 320,
        matte: 'transparent',
      }),
      undefined,
      [],
    );
    expect(mocks.capture).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        project: expect.objectContaining({ id: second.project.id }),
        frame: 22,
      }),
      undefined,
      [],
    );
    const reordered = await createCertifiedCoordinatedPackage(set);
    expect(reordered.artifacts.manifest.v_ografDockThumbnails).toEqual(
      artifacts.manifest.v_ografDockThumbnails,
    );
    expect(artifacts.manifest.v_ografDockThumbnails![first.id]).not.toBe(
      artifacts.manifest.v_ografDockThumbnails![second.id],
    );
  });

  it('applies an output profile to the compiled package without rewriting the project identity', () => {
    const set = createTransitionLogicNewsExample(1_760_000_000_000);
    const before = structuredClone(set);
    const artifacts = buildCoordinatedProjectSetArtifacts(set, getExportProfile('non-realtime'));
    expect(artifacts.errors).toEqual([]);
    expect(artifacts.manifest).toMatchObject({
      id: `${set.id}-nrt`,
      supportsRealTime: false,
      supportsNonRealTime: true,
    });
    expect(set).toEqual(before);
  });

  it('includes the non-realtime profile in standalone HTML without creating a ZIP', async () => {
    const packaged = await createCertifiedCoordinatedHtml(
      createTransitionLogicNewsExample(),
      getExportProfile('non-realtime'),
    );
    expect(packaged.artifacts.manifest.supportsRealTime).toBe(false);
    expect(packaged.artifacts.manifest.supportsNonRealTime).toBe(true);
    expect(packaged.fileName).toMatch(/-non-realtime\.html$/);
    const html = await packaged.blob.text();
    expect(html).toContain('<!doctype html>');
    const payload = JSON.parse(html.match(/id="ograf-package">([\s\S]*?)<\/script>/)![1]!);
    expect(payload.mainJs).toBe(packaged.artifacts.mainJs);
    expect(payload.manifest).toEqual(packaged.artifacts.manifest);
  });

  it('rejects failed certification instead of producing a downloadable archive', async () => {
    mocks.certify.mockResolvedValue({
      valid: false,
      errors: ['Offline replay mismatch'],
      checks: [],
    });
    await expect(
      createCertifiedCoordinatedPackage(createTransitionLogicNewsExample()),
    ).rejects.toThrow(
      'Coordinated export blocked by OGraf compatibility gate: Offline replay mismatch',
    );
    expect(mocks.certify).toHaveBeenCalledTimes(1);
  });

  it('rejects thumbnail rendering failure before certification or packaging', async () => {
    mocks.thumbnail.mockRejectedValue(new Error('Thumbnail render failed'));
    const progress = vi.fn();
    await expect(
      createCertifiedCoordinatedPackage(createTransitionLogicNewsExample(), undefined, {
        onProgress: progress,
      }),
    ).rejects.toThrow('thumbnail-failed (thumbnail): Thumbnail render failed');
    expect(mocks.certify).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalledWith('packaging');
  });

  it('identifies a child whose thumbnail render failed before certification or packaging', async () => {
    const set = createTransitionLogicNewsExample();
    const { id, name } = set.templates[0]!;
    mocks.capture.mockRejectedValueOnce(new Error('Image did not load'));
    const progress = vi.fn();
    await expect(
      createCertifiedCoordinatedPackage(set, undefined, { onProgress: progress }),
    ).rejects.toThrow(`Thumbnail for template "${name}" (${id}): Image did not load`);
    expect(mocks.certify).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalledWith('packaging');
  });

  it('does not run later child captures when cancelled during thumbnail rendering', async () => {
    const abort = new AbortController();
    const reason = new DOMException('Export cancelled.', 'AbortError');
    mocks.capture.mockImplementationOnce(async () => {
      abort.abort(reason);
      return { data: Buffer.from(png).toString('base64') };
    });
    const progress = vi.fn();
    await expect(
      createCertifiedCoordinatedPackage(createTransitionLogicNewsExample(), undefined, {
        signal: abort.signal,
        onProgress: progress,
      }),
    ).rejects.toBe(reason);
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.certify).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalledWith('packaging');
  });

  it('preserves cancellation as cancellation and skips the remaining export stages', async () => {
    const abort = new AbortController();
    const reason = new DOMException('Export cancelled.', 'AbortError');
    const progress = vi.fn((stage: string) => {
      if (stage === 'certification') abort.abort(reason);
    });
    await expect(
      createCertifiedCoordinatedPackage(createTransitionLogicNewsExample(), undefined, {
        signal: abort.signal,
        onProgress: progress,
      }),
    ).rejects.toBe(reason);
    expect(mocks.thumbnail).toHaveBeenCalledWith(expect.anything(), abort.signal);
    expect(mocks.certify).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalledWith('packaging');
  });

  it('rejects unapplied definitions and missing templates before certification', async () => {
    const set = createTransitionLogicNewsExample();
    const withoutDefinition = structuredClone(set);
    delete withoutDefinition.transitionLogic;
    await expect(createCertifiedCoordinatedPackage(withoutDefinition)).rejects.toThrow(
      'Set up and apply playout transitions',
    );
    set.templates = [];
    await expect(createCertifiedCoordinatedPackage(set)).rejects.toThrow('Insert a template');
    expect(mocks.certify).not.toHaveBeenCalled();
  });
});
