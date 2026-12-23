import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTimelineStore } from './timelineStore';
import {
  hydrateWorkspaceState,
  serializeWorkspaceState,
  useWorkspaceStore,
} from './workspaceStore';

afterEach(() => {
  useTimelineStore.setState(useTimelineStore.getInitialState(), true);
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
});

describe('Timeline authoring preferences', () => {
  it('defaults to editing at the playhead and pausing at steps, including for old profiles', () => {
    expect(useTimelineStore.getInitialState()).toMatchObject({
      autoKeyframe: false,
      editScope: 'playhead',
    });
    expect(useWorkspaceStore.getInitialState().editorPreferences.pauseAtOgrafSteps).toBe(true);
    const profile = serializeWorkspaceState(useWorkspaceStore.getState());
    delete profile.editorPreferences?.pauseAtOgrafSteps;
    hydrateWorkspaceState(profile);
    expect(useWorkspaceStore.getState().editorPreferences.pauseAtOgrafSteps).toBe(true);
  });

  it.each([false, true])('restores Stop at Steps set to %s after reloading Studio', (enabled) => {
    const { updateEditorPreferences } = useWorkspaceStore.getState();
    updateEditorPreferences({ pauseAtOgrafSteps: !enabled });
    updateEditorPreferences({ pauseAtOgrafSteps: enabled });
    const profile = serializeWorkspaceState(useWorkspaceStore.getState());
    expect(profile.editorPreferences?.pauseAtOgrafSteps).toBe(enabled);
    updateEditorPreferences({ pauseAtOgrafSteps: !enabled });
    hydrateWorkspaceState(profile);
    expect(useWorkspaceStore.getState().editorPreferences.pauseAtOgrafSteps).toBe(enabled);
  });

  it('clears whole-animation edit intent when switching projects while preserving explicit rehearsal preference', () => {
    const stop = vi.fn();
    useWorkspaceStore.getState().updateEditorPreferences({ pauseAtOgrafSteps: false });
    useTimelineStore.setState({
      autoKeyframe: true,
      isPlaying: true,
      currentFrame: 50,
      controller: { stop, seek: vi.fn(), pause: vi.fn(), play: vi.fn() },
    });
    useTimelineStore.getState().setEditScope('whole-animation');
    useTimelineStore.getState().resetForProjectLoad(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(useTimelineStore.getState()).toMatchObject({
      currentFrame: 0,
      autoKeyframe: false,
      editScope: 'playhead',
      isPlaying: false,
    });
    expect(useWorkspaceStore.getState().editorPreferences.pauseAtOgrafSteps).toBe(false);
  });
});
