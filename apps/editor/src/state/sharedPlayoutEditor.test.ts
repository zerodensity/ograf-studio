import { createProject, createRectangleLayer } from '@ograf-editor/scene-model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectSetStore } from './projectSetStore';
import { useProjectStore } from './projectStore';
import { createProjectSet, type ProjectSetDocument } from './projectSet';
import {
  installSharedPlayoutAutoFollow,
  setSharedPlayoutLiveSnapshot,
  useSharedPlayoutEditor,
} from './sharedPlayoutEditor';
import type { SharedPlayoutSource } from './sharedPlayoutPublish';
import { createDefaultTransitionLogic } from './transitionLogicEditing';

const mocks = vi.hoisted(() => ({
  build:
    vi.fn<(source: SharedPlayoutSource, signal: AbortSignal) => Promise<SharedPlayoutSource>>(),
  links: vi.fn(),
  publish: vi.fn(),
}));

vi.mock('./sharedPlayoutPublish', () => ({
  buildSharedPlayoutPreview: mocks.build,
  getSharedPlayoutLinks: mocks.links,
  publishSharedPlayout: mocks.publish,
  plainSharedPlayoutSource(plainSet: ProjectSetDocument, templateId: string) {
    const template = plainSet.templates.find(({ id }) => id === templateId)!;
    return {
      plainSet,
      templateId,
      project: template.project,
      composition: template.project.compositions[0]!,
    };
  },
}));

const links = {
  viewerUrl: 'http://127.0.0.1:4320/preview/',
  outputUrl: 'http://127.0.0.1:4320/output/',
  operatorUrl: 'http://127.0.0.1:4320/control/test/',
  dockUrl: 'http://127.0.0.1:4320/control/test/?dock=1',
};

// The controller schedules work through queueMicrotask and settled mock promises.
const flushPublication = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function savedProject(name: string) {
  const project = createProject({ name });
  project.compositions[0]!.layers.push({ ...createRectangleLayer(), name: `${name} artwork` });
  return project;
}

describe('Shared Live opening behavior', () => {
  let stopFollowing: (() => void) | undefined;

  beforeEach(() => {
    vi.stubGlobal('window', { clearTimeout });
    useProjectSetStore.getState().clearProjectSet();
    // MCP Reset uses the scene-model starter, rather than the editor-created timeline defaults.
    useProjectStore.getState().loadProject(createProject());
    mocks.build.mockReset().mockImplementation(async (source) => source);
    mocks.links.mockReset().mockResolvedValue(links);
    let publicationNumber = 0;
    // As on the server, an update of the current publication keeps its ID.
    mocks.publish
      .mockReset()
      .mockImplementation(async (_artifacts: unknown, _signal: AbortSignal, updates?: string) => ({
        ...links,
        publicationId:
          updates === `publication-${publicationNumber}`
            ? updates
            : `publication-${++publicationNumber}`,
      }));
    stopFollowing = installSharedPlayoutAutoFollow();
  });

  afterEach(() => {
    stopFollowing?.();
    vi.unstubAllGlobals();
  });

  it('refreshes network links and pairing without rebuilding or replacing the live graphic', async () => {
    useProjectStore.getState().loadProject(savedProject('On air'));
    await flushPublication();
    const before = useSharedPlayoutEditor.getState();
    const next = {
      ...links,
      outputUrl: 'http://192.168.0.8:4320/output/',
      dockPairingRequired: true,
    };
    mocks.links.mockResolvedValueOnce(next);
    expect(await before.refreshLinks?.()).toBe(true);
    await flushPublication();
    const after = useSharedPlayoutEditor.getState();
    expect(after.links).toEqual(next);
    expect(after.publicationId).toBe(before.publicationId);
    expect(after.publishedSource).toBe(before.publishedSource);
    expect(mocks.build).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it('starts sharing the open graphic on recovery after an unavailable listener at startup', async () => {
    stopFollowing?.();
    mocks.links.mockResolvedValueOnce(null);
    stopFollowing = installSharedPlayoutAutoFollow();
    useProjectStore.getState().loadProject(savedProject('Waiting'));
    await flushPublication();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(await useSharedPlayoutEditor.getState().refreshLinks?.()).toBe(true);
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(useSharedPlayoutEditor.getState().publicationName).toBe('Waiting');
  });

  it('ignores old links returned by a publication started before an address change', async () => {
    let finish!: () => void;
    mocks.publish.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ...links, publicationId: 'in-flight' });
        }),
    );
    useProjectStore.getState().loadProject(savedProject('Publishing'));
    await flushPublication();
    const next = { ...links, outputUrl: 'http://192.168.0.8:4320/output/' };
    mocks.links.mockResolvedValueOnce(next);
    await useSharedPlayoutEditor.getState().refreshLinks?.();
    finish();
    await flushPublication();
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      links: next,
      publicationId: 'in-flight',
    });
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it('keeps an empty MCP starter unpublished until its first object is added', async () => {
    await flushPublication();
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      checking: false,
      publicationId: null,
    });
    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();

    const starter = useProjectStore.getState();
    const fieldId = starter.addDataField('text');
    await flushPublication();
    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();

    const layerId = starter.addLayer('rectangle');
    await flushPublication();

    expect(useProjectStore.getState().documentLoadRevision).toBe(starter.documentLoadRevision);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      publicationId: 'publication-1',
      publishedSource: {
        project: { id: starter.project.id },
        composition: {
          id: starter.activeCompositionId,
          layers: [{ id: layerId }],
          dataFields: [{ id: fieldId }],
        },
      },
    });
  });

  it('publishes a saved replacement and publishes a same-ID reopen as a new document', async () => {
    const first = savedProject('First headline');
    useProjectStore.getState().loadProject(first);
    await flushPublication();
    expect(useSharedPlayoutEditor.getState().publicationId).toBe('publication-1');

    const replacement = savedProject('Replacement headline');
    useProjectStore.getState().loadProject(replacement);
    await flushPublication();
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      publicationId: 'publication-2',
      publicationName: replacement.name,
      publishedSource: { project: { id: replacement.id } },
    });

    const reopened = structuredClone(replacement);
    reopened.compositions[0]!.layers[0]!.name = 'Reopened headline artwork';
    useProjectStore.getState().loadProject(reopened);
    await flushPublication();

    expect(mocks.publish).toHaveBeenCalledTimes(3);
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      publicationId: 'publication-3',
      publishedSource: {
        project: { id: replacement.id },
        composition: {
          id: replacement.mainCompositionId,
          layers: [{ name: 'Reopened headline artwork' }],
        },
      },
    });
  });

  it('publishes a plain set as one catalog and leaves Program selection separate from authoring', async () => {
    const first = savedProject('Headline');
    const second = savedProject('Ticker');
    const set = createProjectSet('News set', first);
    const firstId = set.templates[0]!.id;
    const secondId = 'second';
    set.templates.push({ ...set.templates[0]!, id: secondId, name: second.name, project: second });
    useProjectStore.getState().loadProject(first);
    await flushPublication();
    useProjectSetStore.getState().setProjectSet(set);
    useProjectStore.setState({ project: second, activeCompositionId: second.mainCompositionId });
    useProjectSetStore.getState().setActiveTemplateId(secondId);
    await flushPublication();

    expect(mocks.publish).toHaveBeenCalledTimes(2);
    expect(mocks.build.mock.lastCall?.[0]).toMatchObject({
      templateId: firstId,
      plainSet: { templates: [{ id: firstId }, { id: secondId }] },
    });
    const publication = useSharedPlayoutEditor.getState().publicationId!;
    setSharedPlayoutLiveSnapshot(publication, null, secondId, 5);
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      manifestRevision: 5,
      publishedSource: { templateId: secondId, composition: { id: second.mainCompositionId } },
    });
    useProjectStore.setState({ project: first, activeCompositionId: first.mainCompositionId });
    useProjectSetStore.getState().setActiveTemplateId(firstId);
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(2);
    expect(useProjectSetStore.getState().projectSet?.transitionLogic).toBeUndefined();
  });

  it('sends a set again as an update when its template list changes, and only then', async () => {
    const first = savedProject('Headline');
    const second = savedProject('Ticker');
    const third = savedProject('Clock');
    const set = createProjectSet('News set', first);
    const member = set.templates[0]!;
    set.templates.push({ ...member, id: 'second', name: second.name, project: second });
    useProjectStore.getState().loadProject(first);
    await flushPublication();
    useProjectSetStore.getState().setProjectSet(set);
    useProjectSetStore.getState().setActiveTemplateId(member.id);
    await flushPublication();
    // The single template opened first; the set built in the same document updates that session.
    expect(mocks.publish).toHaveBeenCalledTimes(2);
    expect(mocks.publish.mock.calls.map((call) => call[2])).toEqual([undefined, 'publication-1']);
    const shared = useSharedPlayoutEditor.getState().publicationId!;

    // Designing a template leaves the shared copy alone.
    useProjectStore.getState().renameLayer(first.compositions[0]!.layers[0]!.id, 'Edited off air');
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(2);

    const listed = () =>
      (mocks.build.mock.lastCall![0] as { plainSet: ProjectSetDocument }).plainSet.templates.map(
        ({ id, name }) => [id, name],
      );
    const edit = async (templates: ProjectSetDocument['templates']) => {
      useProjectSetStore
        .getState()
        .setProjectSet({ ...useProjectSetStore.getState().projectSet!, templates });
      await flushPublication();
    };
    const added = { ...member, id: 'third', name: third.name, project: third };
    await edit([...set.templates, added]);
    expect(mocks.publish).toHaveBeenCalledTimes(3);
    expect(mocks.publish.mock.lastCall![2]).toBe(shared);
    expect(listed()).toEqual([
      [member.id, member.name],
      ['second', 'Ticker'],
      ['third', 'Clock'],
    ]);
    // The update carries the design edits made since the first copy.
    expect(
      (mocks.build.mock.lastCall![0] as { plainSet: ProjectSetDocument }).plainSet.templates[0]!
        .project.compositions[0]!.layers[0]!.name,
    ).toBe('Edited off air');

    await edit([set.templates[0]!, { ...set.templates[1]!, name: 'Crawl' }, added]);
    expect(mocks.publish).toHaveBeenCalledTimes(4);
    expect(listed()[1]).toEqual(['second', 'Crawl']);

    await edit([set.templates[0]!, added]);
    expect(mocks.publish).toHaveBeenCalledTimes(5);
    expect(mocks.publish.mock.lastCall![2]).toBe(shared);
    expect(listed().map(([id]) => id)).toEqual([member.id, 'third']);

    // The same list in a new object, as an unrelated set edit produces, is not a change.
    await edit([set.templates[0]!, added]);
    expect(mocks.publish).toHaveBeenCalledTimes(5);
  });

  it('continues the session when the shared standalone template becomes part of a set', async () => {
    const first = savedProject('Headline');
    const second = savedProject('Ticker');
    useProjectStore.getState().loadProject(first);
    await flushPublication();
    const shared = useSharedPlayoutEditor.getState().publicationId!;

    // Studio loads the added template as a new document before the set exists.
    const set = createProjectSet('News set', first);
    set.templates.push({ ...set.templates[0]!, id: 'second', name: second.name, project: second });
    const opened = useProjectStore.getState().documentLoadRevision;
    useProjectStore.getState().loadProject(second);
    useProjectSetStore.setState({ projectSet: set, activeTemplateId: 'second' });
    await flushPublication();
    expect(useProjectStore.getState().documentLoadRevision).toBe(opened + 1);
    expect(mocks.publish).toHaveBeenCalledTimes(2);
    expect(mocks.publish.mock.lastCall![2]).toBe(shared);
    // The template that was shared stays the one on Program.
    expect(mocks.build.mock.lastCall![0]).toMatchObject({ templateId: set.templates[0]!.id });

    // Another document is a new session, also when it is a set.
    const other = createProjectSet('Sport set', savedProject('Score'));
    const clock = savedProject('Clock');
    other.templates.push({ ...other.templates[0]!, id: 'clock', name: clock.name, project: clock });
    useProjectStore.getState().loadProject(other.templates[0]!.project);
    useProjectSetStore.setState({
      projectSet: other,
      activeTemplateId: other.templates[0]!.id,
    });
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(3);
    expect(mocks.publish.mock.lastCall![2]).toBeUndefined();
  });

  it('sends a set with Transitions again as an update when its transition logic changes', async () => {
    const first = savedProject('Headline');
    const second = savedProject('Ticker');
    const set = createProjectSet('News set', first);
    const member = set.templates[0]!;
    set.templates.push({ ...member, id: 'second', name: second.name, project: second });
    set.transitionLogic = createDefaultTransitionLogic(set);
    useProjectStore.getState().loadProject(first);
    useProjectSetStore.getState().setProjectSet(set);
    useProjectSetStore.getState().setActiveTemplateId(member.id);
    await flushPublication();
    const shared = useSharedPlayoutEditor.getState().publicationId!;
    const sent = mocks.publish.mock.calls.length;

    // An equal copy of the logic is not a change.
    useProjectSetStore
      .getState()
      .setProjectSet({ ...set, transitionLogic: structuredClone(set.transitionLogic) });
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(sent);

    const logic = structuredClone(set.transitionLogic);
    logic.slots[0]!.name = 'Lower thirds';
    useProjectSetStore.getState().setProjectSet({ ...set, transitionLogic: logic });
    await flushPublication();
    expect(mocks.publish).toHaveBeenCalledTimes(sent + 1);
    expect(mocks.publish.mock.lastCall![2]).toBe(shared);
    expect(mocks.build.mock.lastCall![0]).toMatchObject({
      set: { transitionLogic: { slots: [{ name: 'Lower thirds' }] } },
    });
    expect(useSharedPlayoutEditor.getState().publishedSource).toMatchObject({
      set: { transitionLogic: { slots: [{ name: 'Lower thirds' }] } },
    });
  });

  it('keeps the published artwork while editing its document or opening an empty draft', async () => {
    const saved = savedProject('On air');
    useProjectStore.getState().loadProject(saved);
    await flushPublication();
    const before = useSharedPlayoutEditor.getState();
    expect(before.publicationId).toBe('publication-1');

    const layerId = saved.compositions[0]!.layers[0]!.id;
    useProjectStore.getState().renameLayer(layerId, 'Edited off air');
    await flushPublication();
    expect(useProjectStore.getState().project.compositions[0]!.layers[0]!.name).toBe(
      'Edited off air',
    );
    expect(useSharedPlayoutEditor.getState().publishedSource).toBe(before.publishedSource);

    useProjectStore.getState().loadProject(createProject());
    await flushPublication();
    expect(mocks.build).toHaveBeenCalledTimes(1);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      links,
      publicationId: before.publicationId,
      publicationName: saved.name,
      publishedSource: { composition: { layers: [{ name: 'On air artwork' }] } },
    });
  });

  it('does not replace the viewer with a guide-only draft', async () => {
    const guideProject = savedProject('Guide only');
    guideProject.compositions[0]!.layers[0]!.isGuide = true;
    useProjectStore.getState().loadProject(guideProject);
    await flushPublication();

    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(useSharedPlayoutEditor.getState().publicationId).toBeNull();
  });

  it('publishes a background-only graphic', async () => {
    const background = createProject({ name: 'Solid output' });
    background.compositions[0]!.backgroundColor = '#142532';
    useProjectStore.getState().loadProject(background);
    await flushPublication();

    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(useSharedPlayoutEditor.getState()).toMatchObject({
      publicationName: background.name,
      publishedSource: { composition: { backgroundColor: '#142532', layers: [] } },
    });
  });
});
