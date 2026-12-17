import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { createProject, projectWithNodosLabels } from '@ograf-editor/scene-model';
import { getHistorySnapshot, resetHistory, undo } from './historyStore';
import { setNodosTextureSlotLabel } from './nodosTextureSlots';
import {
  addProjectSetTemplate,
  createProjectSet,
  createProjectSetArchive,
  openProjectSetArchive,
  resolveProjectSetTemplate,
} from './projectSet';
import { activateProjectSetTemplate } from './projectSetSession';
import { useProjectSetStore } from './projectSetStore';
import { useProjectStore } from './projectStore';
import { parseProjectSource } from './studioDocument';

vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
vi.stubGlobal('window', {
  clearTimeout: (timer: ReturnType<typeof setTimeout> | undefined) => clearTimeout(timer),
});

beforeEach(() => {
  useProjectSetStore.getState().clearProjectSet();
  useProjectStore.getState().loadProject(createProject());
  resetHistory();
});

afterAll(() => {
  resetHistory();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('saves a standalone slot label under its exact name and undoes clearing it', () => {
  setNodosTextureSlotLabel('TextureInput3', ' Camera A ');
  setNodosTextureSlotLabel('Camera.Legacy', 'Legacy camera');
  const project = useProjectStore.getState().project;
  const persisted = parseProjectSource(JSON.stringify(project));
  expect(persisted.nodosTextureSlotLabels).toEqual({
    TextureInput3: 'Camera A',
    'Camera.Legacy': 'Legacy camera',
  });
  setNodosTextureSlotLabel('TextureInput3', ' ');
  expect(useProjectStore.getState().project.nodosTextureSlotLabels).toEqual({
    'Camera.Legacy': 'Legacy camera',
  });
  undo();
  expect(useProjectStore.getState().project.nodosTextureSlotLabels).toEqual(
    persisted.nodosTextureSlotLabels,
  );
});

it('keeps standalone labels but removes stale child labels when a set has none', () => {
  const labels = { TextureInput3: 'Camera A' };
  const project = createProject({ nodosTextureSlotLabels: labels });
  expect(projectWithNodosLabels(project, null).nodosTextureSlotLabels).toEqual(labels);
  expect(projectWithNodosLabels(project, {}).nodosTextureSlotLabels).toBeUndefined();
  expect(project.nodosTextureSlotLabels).toEqual(labels);
});

it('shares set labels, preserves current edits, and saves one map in both archive modes', async () => {
  const project = createProject({ name: 'News', nodosTextureSlotLabels: { TextureInput3: 'A' } });
  const set = addProjectSetTemplate(
    createProjectSet('Broadcast', project),
    createProject({ name: 'Weather' }),
  );
  const [first, second] = set.templates;
  expect(first!.project.nodosTextureSlotLabels).toBeUndefined();
  useProjectSetStore.setState({ projectSet: set, activeTemplateId: first!.id });
  useProjectStore.getState().loadProject(resolveProjectSetTemplate(set, first!.id));
  const authored = useProjectStore.getState().project;
  useProjectStore.setState({ project: { ...authored, description: 'Unsaved active edit' } });
  resetHistory();

  setNodosTextureSlotLabel('TextureInput3', 'Main camera');
  expect(getHistorySnapshot().past).toHaveLength(1);
  let updated = useProjectSetStore.getState().projectSet!;
  expect(updated.nodosTextureSlotLabels).toEqual({ TextureInput3: 'Main camera' });
  expect(updated.templates[0]!.project.description).toBe('Unsaved active edit');
  expect(updated.templates.every(({ project }) => !project.nodosTextureSlotLabels)).toBe(true);
  undo();
  expect(useProjectSetStore.getState().projectSet!.nodosTextureSlotLabels).toEqual({
    TextureInput3: 'A',
  });
  expect(useProjectStore.getState().project.description).toBe('Unsaved active edit');

  setNodosTextureSlotLabel('TextureInput3', 'Main camera');
  activateProjectSetTemplate(second!.id);
  updated = useProjectSetStore.getState().projectSet!;
  expect(updated.nodosTextureSlotLabels).toEqual({ TextureInput3: 'Main camera' });
  for (const archiveMode of ['compact', 'compatible'] as const) {
    const archive = await createProjectSetArchive(updated, { archiveMode });
    const reopened = await openProjectSetArchive(archive);
    expect(reopened.nodosTextureSlotLabels).toEqual({ TextureInput3: 'Main camera' });
    expect(reopened.templates[0]!.project.description).toBe('Unsaved active edit');
    expect(reopened.templates.every(({ project }) => !project.nodosTextureSlotLabels)).toBe(true);
  }
});
