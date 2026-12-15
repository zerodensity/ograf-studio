import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@ograf-editor/scene-model';
import { addProjectSetTemplate, createProjectSet, resolveProjectSetTemplate } from './projectSet';
import { useProjectStore } from './projectStore';
import { useProjectSetStore } from './projectSetStore';
import { useStartupScreenStore } from './startupScreenStore';
import { startAutosave } from './useAutosave';

const storage = vi.hoisted(() => ({
  project: vi.fn(),
  set: vi.fn<(session: unknown) => Promise<boolean>>().mockResolvedValue(true),
  clear: vi.fn(async () => {}),
}));
vi.mock('./fileIO', () => ({
  saveAutosave: storage.project,
  saveProjectSetAutosave: storage.set,
  clearProjectSetAutosave: storage.clear,
}));

vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
let stop: (() => void) | undefined;

function openSet() {
  const set = addProjectSetTemplate(
    addProjectSetTemplate(
      createProjectSet('Broadcast', createProject({ name: 'First' })),
      createProject({ name: 'Middle' }),
    ),
    createProject({ name: 'Last' }),
  );
  const id = set.templates[1]!.id;
  useProjectSetStore.setState({ projectSet: set, activeTemplateId: id });
  useProjectStore.getState().loadProject(resolveProjectSetTemplate(set, id));
  return { set, id };
}

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  useStartupScreenStore.getState().close();
  useStartupScreenStore.getState().setPristineStartupProject(null);
  useProjectSetStore.getState().clearProjectSet();
  useProjectStore.getState().newProject();
  storage.project.mockReset();
  storage.set.mockReset().mockResolvedValue(true);
  storage.clear.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.clearAllTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => vi.useRealTimers());

describe('autosave document boundaries', () => {
  it('saves the complete set and current child edits without a standalone child recovery record', async () => {
    const { id } = openSet();
    useProjectStore.getState().setProjectMeta({ description: 'Unsaved middle edit' });
    stop = startAutosave(10);
    await vi.advanceTimersByTimeAsync(20);
    expect(storage.set).toHaveBeenCalledOnce();
    const saved = storage.set.mock.calls[0]![0] as {
      projectSet: ReturnType<typeof createProjectSet>;
      activeTemplateId: string;
    };
    expect(saved.activeTemplateId).toBe(id);
    expect(saved.projectSet.templates.map((template) => template.name)).toEqual([
      'First',
      'Middle',
      'Last',
    ]);
    expect(saved.projectSet.templates[1]!.project.description).toBe('Unsaved middle edit');
    expect(storage.project).not.toHaveBeenCalled();
    expect(storage.clear).not.toHaveBeenCalled();
  });

  it('keeps previous set recovery when persisting a newer set fails', async () => {
    openSet();
    storage.set.mockResolvedValue(false);
    stop = startAutosave(10);
    await vi.advanceTimersByTimeAsync(20);
    expect(storage.set).toHaveBeenCalledOnce();
    expect(storage.clear).not.toHaveBeenCalled();
    expect(storage.project).not.toHaveBeenCalled();
  });

  it('does not clear prior recovery when preparing an inconsistent set snapshot throws', async () => {
    openSet();
    useProjectSetStore.getState().setActiveTemplateId('removed-member');
    stop = startAutosave(10);
    await vi.advanceTimersByTimeAsync(20);
    expect(storage.clear).not.toHaveBeenCalled();
    expect(storage.project).not.toHaveBeenCalled();
  });

  it('still intentionally clears set recovery when the current document is standalone', async () => {
    const project = createProject({ name: 'Standalone replacement' });
    useProjectStore.getState().loadProject(project);
    stop = startAutosave(10);
    await vi.advanceTimersByTimeAsync(20);
    expect(storage.project).toHaveBeenCalledExactlyOnceWith(useProjectStore.getState().project);
    expect(storage.clear).toHaveBeenCalledOnce();
    expect(storage.set).not.toHaveBeenCalled();
  });
});
