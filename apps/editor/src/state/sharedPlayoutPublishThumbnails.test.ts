import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExportArtifacts } from '@ograf-editor/codegen';
import { createProject } from '@ograf-editor/scene-model';
import type { ProjectSetDocument } from './projectSet';

const mocks = vi.hoisted(() => ({
  compileSet: vi.fn(),
  compileSingle: vi.fn(),
  thumbnails: vi.fn(),
  policy: vi.fn(),
}));
vi.mock('./coordinatedCompileTask', () => ({
  buildCoordinatedProjectSetArtifactsTask: mocks.compileSet,
}));
vi.mock('./ografCompatibility', () => ({ buildExportArtifacts: mocks.compileSingle }));
vi.mock('./sharedPlayoutThumbnails', () => ({ withSharedPlayoutDockThumbnails: mocks.thumbnails }));
vi.mock('./pluginSettingsStore', () => ({
  assertStudioRendererPluginsAllowed: mocks.policy,
  useRendererPluginSettingsStore: { getState: () => ({ initialize: vi.fn(async () => {}) }) },
}));
import { buildSharedPlayoutPreview } from './sharedPlayoutPublish';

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
  mocks.thumbnails
    .mockReset()
    .mockImplementation(async (_set, input) => ({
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
});
