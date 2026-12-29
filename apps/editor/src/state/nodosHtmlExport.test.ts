import JSZip from 'jszip';
import { beforeEach, expect, it, vi } from 'vitest';
import { getExportProfile } from '@ograf-editor/codegen';
import { createCustomActionDefinition, createProject } from '@ograf-editor/scene-model';
import { prepareProjectExportFiles } from './exportPackage';
import { addProjectSetTemplate, createProjectSet } from './projectSet';
import { prepareProjectSetExportFiles } from './projectSetExport';
import { createDefaultTransitionLogic } from './transitionLogicEditing';

const mocks = vi.hoisted(() => ({ thumbnail: vi.fn(), certify: vi.fn() }));
vi.mock('./templateThumbnail', () => ({ createTemplateThumbnail: mocks.thumbnail }));
vi.mock('./coordinatedThumbnail', () => ({ createCoordinatedThumbnail: mocks.thumbnail }));
vi.mock('./ografCompatibility', async (original) => ({
  ...(await original<typeof import('./ografCompatibility')>()),
  certifyExportArtifacts: mocks.certify,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.thumbnail.mockResolvedValue(new Blob([new Uint8Array([1])]));
  mocks.certify.mockResolvedValue({ valid: true, errors: [], checks: [] });
});

const profile = getExportProfile('realtime');
const nodosPlayback = { playback: true, selectors: true, actions: true, startOnAir: false };
const payload = async (file: Blob) => {
  const html = await file.text();
  return JSON.parse(html.match(/id="ograf-package">([\s\S]*?)<\/script>/)![1]!);
};
function fixture() {
  const replay = createProject({ name: 'Replay' });
  replay.compositions[0]!.customActions.push(createCustomActionDefinition({ actionId: 'goal' }));
  return addProjectSetTemplate(
    createProjectSet('Game', createProject({ name: 'Scoreboard' })),
    replay,
  );
}

it('applies playback settings to the HTML and leaves the certified ZIP untouched', async () => {
  const project = createProject();
  const files = await prepareProjectExportFiles(project, project.compositions[0]!, profile, {
    format: 'both',
    nodosPlayback,
  });
  expect(mocks.certify).toHaveBeenCalledOnce();
  const zip = await JSZip.loadAsync(await files[0]!.blob.arrayBuffer());
  const page = await payload(files[1]!.blob);
  expect(page.nodos.playback).toMatchObject({ mode: 'single', show: 'Show', startOnAir: false });
  expect(page.mainJs).toBe(await zip.file('main.js')!.async('string'));
  expect(page.manifest).not.toHaveProperty('nodos');
});

it.each(['html', 'both'] as const)(
  'certifies each independent member once for %s',
  async (format) => {
    const set = fixture();
    const files = await prepareProjectSetExportFiles(set, profile, { format, nodosPlayback });
    expect(mocks.certify).toHaveBeenCalledTimes(2);
    expect(files.map((file) => file.fileName)).toEqual([
      ...(format === 'both' ? ['Game-realtime.ograf-set.zip'] : []),
      'Game-realtime.html',
    ]);
    const page = await payload(files.at(-1)!.blob);
    expect(page.nodos.playback).toMatchObject({
      mode: 'independent',
      show: 'Show',
      template: 'Template',
      actions: [expect.objectContaining({ pin: 'Action.1.goal', templateIndex: 1 })],
    });
    expect(page.templates.map((t: { name: string }) => t.name)).toEqual(['Scoreboard', 'Replay']);
    for (const [index, member] of page.templates.entries()) {
      expect(member.mainJs).toBe(mocks.certify.mock.calls[index]![0].mainJs);
    }
    if (format === 'both') {
      const zip = await JSZip.loadAsync(await files[0]!.blob.arrayBuffer());
      expect(zip.file(/\.ograf\.zip$/)).toHaveLength(2);
    }
  },
);

it('blocks the entire HTML player if a member fails certification', async () => {
  mocks.certify
    .mockResolvedValueOnce({ valid: true, errors: [], checks: [] })
    .mockResolvedValueOnce({ valid: false, errors: ['failed check'], checks: [] });
  await expect(
    prepareProjectSetExportFiles(fixture(), profile, { format: 'html', nodosPlayback }),
  ).rejects.toThrow('Template "Replay" could not be certified');
});

it.each(['html', 'both'] as const)(
  'keeps lane selectors on the coordinated %s path',
  async (format) => {
    const set = fixture();
    const graph = (set.transitionLogic = createDefaultTransitionLogic(set));
    const files = await prepareProjectSetExportFiles(set, profile, { format, nodosPlayback });
    const page = await payload(files.at(-1)!.blob);
    expect(page.nodos.playback).toMatchObject({
      mode: 'coordinated',
      lanes: [{ slotId: graph.slots[0]!.id, states: graph.states.map((state) => state.id) }],
    });
    expect(page.nodos.playback).not.toHaveProperty('show');
    expect(mocks.certify).toHaveBeenCalledOnce();
  },
);
