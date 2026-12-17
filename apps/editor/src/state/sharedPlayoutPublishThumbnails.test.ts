import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportArtifacts } from '@ograf-editor/codegen';
import { createProject } from '@ograf-editor/scene-model';
import { createProjectSet, type ProjectSetDocument } from './projectSet';

const mocks = vi.hoisted(() => ({
  compileSet: vi.fn(),
  compileSingle: vi.fn(),
  thumbnails: vi.fn(),
  capture: vi.fn(),
  policy: vi.fn(),
}));
vi.mock('./coordinatedCompileTask', () => ({
  buildCoordinatedProjectSetArtifactsTask: mocks.compileSet,
}));
vi.mock('./ografCompatibility', () => ({ buildExportArtifacts: mocks.compileSingle }));
vi.mock('./sharedPlayoutThumbnails', () => ({
  withSharedPlayoutDockThumbnails: mocks.thumbnails,
  capturePublishedTemplateThumbnail: mocks.capture,
}));
vi.mock('./pluginSettingsStore', () => ({
  assertStudioRendererPluginsAllowed: mocks.policy,
  useRendererPluginSettingsStore: { getState: () => ({ initialize: vi.fn(async () => {}) }) },
}));
import {
  buildSharedPlayoutPreview,
  plainSharedPlayoutSource,
  publishSharedPlayout,
} from './sharedPlayoutPublish';

function artifacts(coordinated = true): ExportArtifacts {
  return {
    manifestFileName: 'live.ograf.json',
    manifest: {
      $schema: 'https://ograf.ebu.io/v1/specification/json-schemas/graphics/schema.json',
      id: 'live',
      name: 'Live',
      main: 'main.js',
      supportsRealTime: true,
      supportsNonRealTime: false,
    },
    ...(coordinated
      ? {
          transitionDescriptor: { templates: [], sharedInstances: [] } as unknown as NonNullable<
            ExportArtifacts['transitionDescriptor']
          >,
        }
      : {}),
    mainJs: 'runtime bytes',
    resources: [],
    projectErrors: [],
    manifestErrors: [],
    errors: [],
    valid: true,
  };
}

beforeEach(() => {
  mocks.compileSet.mockReset().mockResolvedValue(artifacts());
  mocks.compileSingle.mockReset().mockReturnValue(artifacts(false));
  mocks.capture.mockReset().mockResolvedValue(undefined);
  mocks.thumbnails.mockReset().mockImplementation(async (_set, input) => ({
    ...input,
    manifest: {
      ...input.manifest,
      v_ografDockThumbnails: { title: 'assets/dock-thumbnails/template-1.png' },
    },
  }));
  mocks.policy.mockReset();
});

describe('Live publication thumbnail integration', () => {
  it('captures from the same compiled source snapshot, only after renderer trust validation', async () => {
    const project = createProject();
    const set = { templates: [{ id: 'title', name: 'Title', project }] } as ProjectSetDocument;
    const signal = new AbortController().signal;
    const result = await buildSharedPlayoutPreview({ set }, signal);
    expect(mocks.thumbnails).toHaveBeenCalledOnce();
    expect(mocks.thumbnails.mock.calls[0]?.[0]).toBe(mocks.compileSet.mock.calls[0]?.[0]);
    expect(mocks.thumbnails.mock.calls[0]?.[2]).toBe(signal);
    expect(mocks.policy.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.thumbnails.mock.invocationCallOrder[0]!,
    );
    expect(result.manifest.v_ografDockThumbnails?.title).toBe(
      'assets/dock-thumbnails/template-1.png',
    );
    expect(project).not.toHaveProperty('v_ografDockThumbnails');
  });

  it('does not capture when compilation fails or its publication has been cancelled', async () => {
    const set = { templates: [] } as unknown as ProjectSetDocument;
    mocks.compileSet.mockResolvedValueOnce({
      ...artifacts(),
      valid: false,
      errors: ['Invalid set'],
    });
    await expect(buildSharedPlayoutPreview({ set }, new AbortController().signal)).rejects.toThrow(
      'Invalid set',
    );
    expect(mocks.thumbnails).not.toHaveBeenCalled();
    const controller = new AbortController();
    controller.abort();
    await expect(buildSharedPlayoutPreview({ set }, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(mocks.thumbnails).not.toHaveBeenCalled();
  });

  it('does not alter ordinary single-template build behavior', async () => {
    const project = createProject();
    const result = await buildSharedPlayoutPreview(
      { project, composition: project.compositions[0]! },
      new AbortController().signal,
    );
    expect(result).toBe(mocks.compileSingle.mock.results[0]!.value);
    expect(mocks.compileSet).not.toHaveBeenCalled();
    expect(mocks.thumbnails).not.toHaveBeenCalled();
  });

  it('publishes distinct native packages for a plain set without creating transitions', async () => {
    const first = createProject({ name: 'Headline' });
    const second = createProject({ name: 'Ticker' });
    second.compositions[0]!.frameRate = 50;
    const set = createProjectSet('News', first);
    const firstId = set.templates[0]!.id;
    set.templates.push({
      ...set.templates[0]!,
      id: 'ticker',
      name: 'Ticker',
      project: second,
      inheritSettings: false,
    });
    mocks.compileSingle.mockImplementation((project, composition) => ({
      ...artifacts(false),
      manifest: { ...artifacts(false).manifest, name: project.name },
      mainJs: `standalone ${composition.frameRate}`,
    }));
    const signal = new AbortController().signal;
    const result = await buildSharedPlayoutPreview(plainSharedPlayoutSource(set, firstId), signal);
    expect(mocks.compileSet).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledTimes(2);
    expect(set.transitionLogic).toBeUndefined();
    expect(result.plainSet).toMatchObject({
      activeTemplateId: firstId,
      templates: [
        { id: firstId, name: 'Headline', mainJs: `standalone ${first.compositions[0]!.frameRate}` },
        { id: 'ticker', name: 'Ticker', mainJs: 'standalone 50' },
      ],
    });
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            publicationId: 'example-publication',
            viewerUrl: 'http://127.0.0.1/preview/',
            outputUrl: 'http://127.0.0.1/output/',
            operatorUrl: 'http://127.0.0.1/control/example/',
            dockUrl: 'http://127.0.0.1/control/example/?dock=1',
          }),
        ),
    );
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', { location: { href: 'http://127.0.0.1/' } });
    try {
      await publishSharedPlayout(result, signal);
      const [, request] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(String(request.body))).toEqual({ plainSet: result.plainSet });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
