import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  computeKeyframeFrames,
  createLayerOfKind,
  createLayerKeyframe,
  createDefaultTransform,
  createAnimationTracksFromLegacyLayer,
  createProject,
  getLayerGroups,
  migrateProject,
} from '@ograf-editor/scene-model';
import { validateProject } from '@ograf-editor/validation';
import { useProjectStore, getActiveComposition } from './projectStore';
import { useProjectSetStore } from './projectSetStore';
import {
  createProjectSet,
  addProjectSetTemplate,
  saveProjectSetTemplateEdits,
  createProjectSetArchive,
  openProjectSetArchive,
  resolveProjectSetTemplate,
} from './projectSet';
import type { PreparedDesign, DesignFormat } from './designResource';

const state = useProjectStore.getState;
const scene = () => getActiveComposition(state().project, state().activeCompositionId);
function example(name: string, format: DesignFormat): PreparedDesign {
  const layers = (['rectangle', 'text', 'text'] as const).map((type, i) => {
    const layer = createLayerOfKind(type);
    layer.name = ['panel', 'headline', 'caption'][i]!;
    if (i) layer.groupId = 'source-group';
    layer.keyframes = computeKeyframeFrames(scene()).map(({ frame }) =>
      createLayerKeyframe(
        frame,
        createDefaultTransform({ x: 50 + i, y: 100, width: 400, height: 72, opacity: 1 }),
      ),
    );
    layer.animationTracks = createAnimationTracksFromLegacyLayer(layer);
    return layer;
  });
  return { name, format, layers };
}
const place = (id: string) => state().instantiateComponent(id, { x: 0, y: 0 }, true);

describe('editable design resources', () => {
  beforeEach(() => {
    useProjectSetStore.getState().clearProjectSet();
    state().newProject();
  });
  afterEach(() => useProjectSetStore.getState().clearProjectSet());

  it.each(['psd', 'svg'] as const)(
    'stages five %s files and places one twice with distinct groups and editable layers',
    (format) => {
      const before = structuredClone(scene());
      const designs = Array.from({ length: 5 }, (_, i) => example('Artwork ' + i, format));
      state().addDesignResources(designs);
      expect({ ...scene(), components: [] }).toEqual(before);
      expect(scene().components).toHaveLength(5);
      const source = scene().components[2]!;
      expect(source).toMatchObject({ name: 'Artwork 2', scope: 'local', designFormat: format });
      const one = place(source.id),
        two = place(source.id);
      expect(new Set([...one, ...two]).size).toBe(6);
      expect(scene().layers.map((l) => l.name)).toEqual([
        'panel',
        'headline',
        'caption',
        'panel',
        'headline',
        'caption',
      ]);
      expect(new Set(scene().layers.map((l) => l.componentLink?.componentId))).toEqual(
        new Set([source.id]),
      );
      expect(new Set(scene().layers.map((l) => l.componentLink?.instanceId)).size).toBe(2);
      expect(scene().layers[0]!.keyframes[0]!.transform.x).toBe(50);
      const groups = getLayerGroups(scene());
      expect(groups.filter((g) => g.parentGroupId === null)).toHaveLength(2);
      expect(groups.filter((g) => g.parentGroupId !== null)).toHaveLength(2);
      expect(scene().layers[1]!.groupId).toBe(scene().layers[2]!.groupId);
      expect(scene().layers[1]!.groupId).not.toBe(scene().layers[4]!.groupId);
      state().updateLayerElement(one[1]!, { content: 'First copy' });
      expect(scene().layers[1]!.element).toMatchObject({ content: 'First copy' });
      expect(scene().layers[4]!.element).toMatchObject({ content: 'Text' });
      expect(scene().components[2]!.layers[1]!.element).toMatchObject({ content: 'Text' });
      expect(validateProject(state().project).errors).toEqual([]);
      expect(() => state().removeComponent(source.id)).toThrow();
      state().removeComponent(scene().components[0]!.id);
      expect(scene().components).toHaveLength(4);
    },
  );

  it('keeps deleted children removed and releases each design after the last copy is deleted', () => {
    state().addDesignResources([example('Artwork', 'svg')]);
    const id = scene().components[0]!.id;
    const first = place(id),
      second = place(id);
    state().removeLayer(second[1]!);
    expect(scene().layers.map((layer) => layer.id)).toEqual([...first, second[0], second[2]]);
    state().removeLayer(second[0]!);
    state().removeLayer(second[2]!);
    expect(scene().layers.map((layer) => layer.id)).toEqual(first);
    state().removeLayers(first);
    expect(scene().layers).toHaveLength(0);
    state().removeComponent(id);
    expect(scene().components).toHaveLength(0);
    expect(validateProject(state().project).errors).toEqual([]);
  });

  it('rejects an invalid batch without publishing any changes or leaving an invalid source', () => {
    const previous = state().project;
    const bad = example('Broken', 'svg');
    const text = bad.layers[1]!.element;
    if (text.type !== 'text') throw new Error('Expected text.');
    text.minFontSize = text.fontSize + 1;
    let published = 0;
    const unsubscribe = useProjectStore.subscribe(() => published++);
    try {
      expect(() => state().addDesignResources([example('Valid', 'psd'), bad])).toThrow(
        /headline.*minimum font size/,
      );
      expect(state().project).toBe(previous);
      expect(published).toBe(0);
    } finally {
      unsubscribe();
    }
  });

  it('retains unused designs across reopening and places them on the current timeline', () => {
    state().addDesignResources([example('Art', 'psd')]);
    state().loadProject(migrateProject(JSON.parse(JSON.stringify(state().project))));
    expect(scene().layers).toHaveLength(0);
    expect(scene().components[0]?.designFormat).toBe('psd');
    state().addKeyframe();
    place(scene().components[0]!.id);
    expect(validateProject(state().project).errors).toEqual([]);
  });

  it('keeps sources local when saving a template set, including an unplaced design', async () => {
    let set = addProjectSetTemplate(
      createProjectSet('News', state().project),
      createProject({ name: 'Other' }),
    );
    const first = set.templates[0]!.id,
      second = set.templates[1]!.id;
    useProjectSetStore.getState().setProjectSet(set);
    useProjectSetStore.getState().setActiveTemplateId(first);
    state().addDesignResources([example('One', 'svg'), example('Two', 'psd')]);
    place(scene().components[0]!.id);
    set = saveProjectSetTemplateEdits(set, first, state().project);
    const archived = await createProjectSetArchive(set);
    const reopened = await openProjectSetArchive(await archived.arrayBuffer());
    const restored = resolveProjectSetTemplate(reopened, first);
    expect(restored.compositions[0]!.components.map((c) => c.designFormat)).toEqual(['svg', 'psd']);
    expect(restored.compositions[0]!.layers).toHaveLength(3);
    expect(resolveProjectSetTemplate(reopened, second).compositions[0]!.components).toHaveLength(0);
    expect(validateProject(restored).errors).toEqual([]);
  });
});
