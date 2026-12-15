import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProject,
  createComposition,
  createLayerKeyframe,
  createDefaultTransform,
  getLayerGroups,
  layerGroupMembers,
  exactLayerGroup,
  createLayerVisualRule,
  createLayerOfKind,
  createLayerGroup,
  updateLayerGroup,
  addLayerModifier,
} from '@ograf-editor/scene-model';
import { compileDescriptor } from '@ograf-editor/codegen';
import { validateProject } from '@ograf-editor/validation';
import { useProjectStore } from './projectStore';
import { selectionIdsForLayer } from '../canvas/groupSelection';
import { copyLayers, pasteLayers } from './layerCommands';
import { useSelectionStore } from './selectionStore';
import {
  createProjectSet,
  createProjectSetArchive,
  openProjectSetArchive,
  resolveProjectSetTemplate,
} from './projectSet';
import { runDiscreteHistoryStep, resetHistory, undo, redo } from './historyStore';

vi.stubGlobal('window', { clearTimeout, setTimeout });
afterAll(() => vi.unstubAllGlobals());
const active = () => useProjectStore.getState().project.compositions[0]!;
function fixture() {
  const project = createProject();
  const c = project.compositions[0]!;
  const face = createLayerOfKind('rectangle');
  const mask = createLayerOfKind('ellipse');
  const name = createLayerOfKind('text');
  const score = createLayerOfKind('rectangle');
  face.mask = { sourceLayerId: mask.id, mode: 'alpha', inverted: false };
  mask.isMaskOnly = true;
  name.parentId = score.id;
  c.layers.push(face, mask, name, score);
  for (const l of c.layers) {
    l.animationTrackMode = 'independent';
    l.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
  }
  const badge = createLayerGroup(c, [face.id, mask.id], 'Badge');
  const text = createLayerGroup(c, [name.id, score.id], 'Text');
  name.visualRules = [
    createLayerVisualRule({
      name: 'Click',
      trigger: 'click',
      hostGroupId: text,
      actions: [{ type: 'toggle-visibility', targetGroupId: badge }],
    }),
  ];
  addLayerModifier(score, 'auto-size', { source: { kind: 'layer', layerId: name.id } });
  const compiled = compileDescriptor(c);
  const row = createLayerGroup(
    c,
    c.layers.map((l) => l.id),
    'Match 01',
  );
  updateLayerGroup(c, row, { color: '#334499', collapsed: true });
  return { project, c, compiled, badge, text, row };
}
describe('layer group editor integration', () => {
  beforeEach(() => {
    useSelectionStore.getState().select(null);
    resetHistory();
  });
  it('survives a set archive round trip without adding group rows to playout or changing rules', async () => {
    const { project, c, compiled, row } = fixture();
    expect(compileDescriptor(c)).toEqual(compiled);
    const set = createProjectSet('Scoreboard', project);
    const bytes = await (await createProjectSetArchive(set)).arrayBuffer();
    const opened = await openProjectSetArchive(bytes);
    const resolved = resolveProjectSetTemplate(opened, opened.templates[0]!.id);
    const main = resolved.compositions[0]!;
    expect(getLayerGroups(main)).toEqual(getLayerGroups(c));
    expect(
      exactLayerGroup(
        main,
        main.layers.map((l) => l.id),
      ),
    ).toBe(row);
    expect(compileDescriptor(main).layers).toEqual(compiled.layers);
    expect(validateProject(resolved).errors).toEqual([]);
  });
  it('duplicates each branch and keeps the copied mask, rule, modifier and parent references independent', () => {
    const { project, row, badge, text } = fixture();
    const s = useProjectStore.getState();
    s.loadProject(project);
    const ids = runDiscreteHistoryStep(() => s.duplicateLayerGroup(row), 'Duplicate group');
    const c = active();
    expect(ids).toHaveLength(4);
    const copies = ids.map((id) => c.layers.find((l) => l.id === id)!);
    const [face, mask, name, score] = copies;
    const copyId = exactLayerGroup(c, ids)!;
    expect(getLayerGroups(c)).toHaveLength(6);
    expect(copyId).not.toBe(row);
    expect(getLayerGroups(c).filter((g) => g.parentGroupId === copyId)).toHaveLength(2);
    expect(selectionIdsForLayer(c, name!.id)).toEqual(ids);
    expect(face!.mask?.sourceLayerId).toBe(mask!.id);
    expect(face!.groupId).not.toBe(badge);
    expect(name!.groupId).not.toBe(text);
    expect(name!.parentId).toBe(score!.id);
    expect(name!.visualRules?.[0]).toMatchObject({
      hostGroupId: name!.groupId,
      actions: [{ targetGroupId: face!.groupId }],
    });
    expect(score!.modifiers?.[0]?.params).toMatchObject({ source: { layerId: name!.id } });
    expect(validateProject(useProjectStore.getState().project).errors).toEqual([]);
    undo();
    expect(getLayerGroups(active())).toHaveLength(3);
    redo();
    expect(layerGroupMembers(active(), copyId).map((l) => l.id)).toEqual(ids);
  });
  it('preserves metadata on clipboard paste into a different composition', () => {
    const { project, c } = fixture();
    const s = useProjectStore.getState();
    const destination = createComposition({ name: 'Destination' });
    project.compositions.push(destination);
    s.loadProject(project);
    expect(copyLayers(c.layers.map((l) => l.id))).toBe(4);
    s.setActiveComposition(destination.id);
    const ids = pasteLayers();
    const pasted = useProjectStore.getState().project.compositions[1]!;
    const groups = getLayerGroups(pasted);
    expect(groups).toHaveLength(3);
    const copied = groups.find((g) => g.name === 'Match 01')!;
    expect(copied).toMatchObject({ collapsed: true, color: '#334499', parentGroupId: null });
    expect(groups.filter((g) => g.parentGroupId === copied.id)).toHaveLength(2);
    expect(layerGroupMembers(pasted, copied.id).map((l) => l.id)).toEqual(ids);
  });
  it('records a nested reorder as one history step and rejects cycles atomically', () => {
    const { project, row, badge, text } = fixture();
    const s = useProjectStore.getState();
    s.loadProject(project);
    const original = structuredClone(active());
    expect(() => s.moveLayerItems([{ groupId: row }], 'inside', { groupId: badge })).toThrow(
      /itself/,
    );
    expect(active()).toEqual(original);
    runDiscreteHistoryStep(
      () => s.moveLayerItems([{ groupId: badge }], 'before', { groupId: text }),
      'Move badge',
    );
    const result = structuredClone(active());
    expect(result.layers[3]!.groupId).toBe(badge);
    undo();
    expect(active()).toEqual(original);
    redo();
    expect(active()).toEqual(result);
  });
});
