import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportArtifacts } from '@ograf-editor/codegen';
import { createProject } from '@ograf-editor/scene-model';
import type { ProjectSetDocument } from './projectSet';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  resolve: vi.fn(),
  fullscreen: false,
  listeners: new Set<() => void>(),
}));
vi.mock('./templateThumbnail', () => ({ createTemplateThumbnail: mocks.capture }));
vi.mock('./projectSet', () => ({ resolveProjectSetTemplate: mocks.resolve }));
vi.mock('./previewPresentationStore', () => ({
  isPreviewPresentationFullscreen: () => mocks.fullscreen,
  subscribePreviewPresentationFullscreen: (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));
vi.mock('./previewBackgroundWork', () => ({
  schedulePreviewBackgroundWork: (work: () => void) => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) work();
    });
    return () => {
      cancelled = true;
    };
  },
}));
import { withSharedPlayoutDockThumbnails } from './sharedPlayoutThumbnails';

const png = () =>
  new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0])], { type: 'image/png' });
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
function fixture(ids = ['title', 'score']) {
  const set = {
    templates: ids.map((id) => ({ id, name: id, project: createProject({ name: id }) })),
  } as ProjectSetDocument;
  const artifacts: ExportArtifacts = {
    manifestFileName: 'test.ograf.json',
    manifest: {
      $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json',
      id: 'test',
      name: 'Test',
      main: 'main.js',
      supportsRealTime: true,
      supportsNonRealTime: false,
      v_ografDiscovery: {
        version: 1,
        kind: 'package',
        catalog: {
          version: 1,
          id: 'test',
          name: 'Test',
          templates: ids.map((id) => ({ id, name: id })),
          slots: [],
          states: ids.map((id) => ({
            id: `${id}-state`,
            name: id,
            templateId: id,
            slotId: 'lane',
            schema: {},
            defaults: {},
            actions: [],
          })),
          actions: [],
          defaults: {},
        },
      },
    },
    mainJs: 'runtime bytes',
    resources: [],
    errors: [],
    projectErrors: [],
    manifestErrors: [],
    valid: true,
  };
  return { set, artifacts };
}

beforeEach(() => {
  mocks.fullscreen = false;
  mocks.capture.mockReset().mockImplementation(async () => png());
  mocks.resolve
    .mockReset()
    .mockImplementation(
      (set: ProjectSetDocument, id: string) =>
        set.templates.find((entry) => entry.id === id)!.project,
    );
});

describe('coordinated Live dock thumbnails', () => {
  it('captures eligible catalog templates once, deduplicates images and leaves the original package intact', async () => {
    const { set, artifacts } = fixture(['../Title with spaces', 'score', 'unused']);
    const catalog = artifacts.manifest.v_ografDiscovery!;
    if (catalog.kind !== 'package') throw new Error('Expected catalog');
    catalog.catalog.states = catalog.catalog.states.filter(
      (state) => state.templateId !== 'unused',
    );
    catalog.catalog.templates.push(catalog.catalog.templates[0]!);
    catalog.catalog.states.push({ ...catalog.catalog.states[0]!, id: 'second-preset' });
    const before = JSON.stringify({ set, artifacts });
    const result = await withSharedPlayoutDockThumbnails(
      set,
      artifacts,
      new AbortController().signal,
    );
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    expect(mocks.resolve.mock.calls.map(([, id]) => id)).toEqual(['../Title with spaces', 'score']);
    expect(result.manifest.v_ografDockThumbnails).toEqual({
      '../Title with spaces': 'assets/dock-thumbnails/template-1.png',
      score: 'assets/dock-thumbnails/template-1.png',
    });
    expect(result.resources).toHaveLength(1);
    expect(result.resources[0]).toMatchObject({
      path: 'assets/dock-thumbnails/template-1.png',
      base64: true,
      mimeType: 'image/png',
    });
    expect(result.mainJs).toBe(artifacts.mainJs);
    expect(result.valid).toBe(true);
    expect(JSON.stringify({ set, artifacts })).toBe(before);
    // Repeated publication preparation for the same immutable source revision reuses its PNGs.
    await withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal);
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });

  it('keeps one browser capture in flight and avoids existing package paths', async () => {
    const { set, artifacts } = fixture();
    artifacts.resources.push({
      path: 'assets/dock-thumbnails/template-1.png',
      data: 'original',
      base64: false,
    });
    let release!: (blob: Blob) => void;
    mocks.capture.mockImplementationOnce(
      () =>
        new Promise<Blob>((resolve) => {
          release = resolve;
        }),
    );
    const work = withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal);
    await flush();
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    release(png());
    const result = await work;
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    expect(result.manifest.v_ografDockThumbnails?.title).toBe(
      'assets/dock-thumbnails/template-2.png',
    );
    expect(result.resources[0]?.data).toBe('original');
  });

  it('retains name-only fallback after a capture failure while later templates still receive previews', async () => {
    const { set, artifacts } = fixture();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.capture.mockRejectedValueOnce(new Error('Shader capture unavailable'));
      const result = await withSharedPlayoutDockThumbnails(
        set,
        artifacts,
        new AbortController().signal,
      );
      expect(result.manifest.v_ografDockThumbnails).toEqual({
        score: 'assets/dock-thumbnails/template-1.png',
      });
      expect(warning).toHaveBeenCalledOnce();
      expect(warning.mock.calls[0]?.[0]).toContain('name remains selectable');
      expect(result.errors).toEqual([]);
      expect(result.manifest.v_ografDiscovery).toBe(artifacts.manifest.v_ografDiscovery);
    } finally {
      warning.mockRestore();
    }
  });

  it('abandons a cancelled publication without accepting its late capture', async () => {
    const { set, artifacts } = fixture();
    let release!: (blob: Blob) => void;
    mocks.capture.mockImplementationOnce(
      () =>
        new Promise<Blob>((resolve) => {
          release = resolve;
        }),
    );
    const controller = new AbortController();
    const work = withSharedPlayoutDockThumbnails(set, artifacts, controller.signal);
    await flush();
    controller.abort();
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
    release(png());
    await flush();
    expect(artifacts.manifest.v_ografDockThumbnails).toBeUndefined();
    expect(artifacts.resources).toEqual([]);
    expect(mocks.capture).toHaveBeenCalledOnce();
  });

  it('does not hold Live publication behind fullscreen thumbnail scheduling', async () => {
    const { set, artifacts } = fixture();
    mocks.fullscreen = true;
    await expect(
      withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal),
    ).resolves.toBe(artifacts);
    expect(mocks.capture).not.toHaveBeenCalled();
    mocks.fullscreen = false;
    let release!: (blob: Blob) => void;
    mocks.capture.mockImplementationOnce(
      () =>
        new Promise<Blob>((resolve) => {
          release = resolve;
        }),
    );
    const work = withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal);
    await flush();
    mocks.fullscreen = true;
    for (const listener of mocks.listeners) listener();
    await expect(work).resolves.toBe(artifacts);
    release(png());
    await flush();
    expect(mocks.capture).toHaveBeenCalledOnce();
    expect(mocks.listeners.size).toBe(0);
  });

  it('omits optional images that would exceed publication or per-thumbnail bounds', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { set, artifacts } = fixture(['title']);
      mocks.capture.mockResolvedValueOnce(new Blob([new Uint8Array(256 * 1024 + 1)]));
      await expect(
        withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal),
      ).resolves.toBe(artifacts);
      const nearLimit = fixture(['title']);
      nearLimit.artifacts.mainJs = 'x'.repeat(32 * 1024 * 1024);
      await expect(
        withSharedPlayoutDockThumbnails(
          nearLimit.set,
          nearLimit.artifacts,
          new AbortController().signal,
        ),
      ).resolves.toBe(nearLimit.artifacts);
      const full = fixture(['title']);
      full.artifacts.resources = Array.from({ length: 1024 }, (_, index) => ({
        path: `assets/existing-${index}.png`,
        data: '',
        base64: true,
      }));
      mocks.capture.mockClear();
      await expect(
        withSharedPlayoutDockThumbnails(full.set, full.artifacts, new AbortController().signal),
      ).resolves.toBe(full.artifacts);
      expect(mocks.capture).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });

  it('leaves ordinary single-template publications unchanged', async () => {
    const { set, artifacts } = fixture();
    artifacts.manifest.v_ografDiscovery = { version: 1, kind: 'graphic' };
    await expect(
      withSharedPlayoutDockThumbnails(set, artifacts, new AbortController().signal),
    ).resolves.toBe(artifacts);
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
