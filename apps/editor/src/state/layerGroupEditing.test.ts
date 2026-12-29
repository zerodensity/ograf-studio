import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProject,
  createComposition,
  createFieldDefinition,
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
import { canSetLayerGroupParent, layerGroupParent } from './layerGroupParenting';
import { selectionIdsForLayer } from '../canvas/groupSelection';
import { copyLayers, pasteLayers } from './layerCommands';
import { useSelectionStore } from './selectionStore';
import {
  createProjectSet,
  createProjectSetArchive,
  openProjectSetArchive,
  resolveProjectSetTemplate,
} from './projectSet';
import {
  getHistorySnapshot,
  runDiscreteHistoryStep,
  resetHistory,
  undo,
  redo,
} from './historyStore';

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

function parentFixture() {
  const result = fixture();
  const parent = createLayerOfKind('rectangle');
  const other = createLayerOfKind('ellipse');
  for (const layer of [parent, other, result.c.layers[0]!]) {
    layer.animationTrackMode = 'independent';
    layer.keyframes = [
      createLayerKeyframe(0, createDefaultTransform()),
      createLayerKeyframe(20, createDefaultTransform({ x: 325, rotation: 15 })),
    ];
  }
  result.c.layers.push(parent, other);
  return { ...result, parent, other };
}

function sharedParent(groupId: string) {
  const members = layerGroupMembers(active(), groupId).map((layer) => layer.id);
  return layerGroupParent(members, new Map(active().layers.map((layer) => [layer.id, layer])));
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

  it('parents only the free roots in a collapsed group and clears just the shared links', () => {
    const { project, row, parent, other } = parentFixture();
    const s = useProjectStore.getState();
    s.loadProject(project);
    resetHistory();
    const before = structuredClone(active());
    expect(sharedParent(row)).toBeNull();
    expect(canSetLayerGroupParent(active(), row, parent.id)).toBe(true);
    runDiscreteHistoryStep(() => s.setLayerGroupParent(row, parent.id), 'Parent group');
    const expected = structuredClone(before);
    for (const layer of layerGroupMembers(expected, row))
      if (!layer.parentId) layer.parentId = parent.id;
    // This compares all keys, masks, Rules, modifiers, order and group metadata too.
    expect(active()).toEqual(expected);
    expect(sharedParent(row)).toBe(parent.id);
    expect(canSetLayerGroupParent(active(), row, other.id)).toBe(false);
    expect(() => s.setLayerGroupParent(row, other.id)).toThrow(/already has a parent/);
    expect(getHistorySnapshot().past).toHaveLength(1);
    undo();
    expect(active()).toEqual(before);
    redo();
    expect(active()).toEqual(expected);
    expect(canSetLayerGroupParent(active(), row, null)).toBe(true);
    runDiscreteHistoryStep(() => s.setLayerGroupParent(row, null), 'Clear group parent');
    expect(active()).toEqual(before);
    undo();
    expect(active()).toEqual(expected);
  });

  it('preserves mixed external parents, internal links and unrelated children', () => {
    const { project, row, c, parent, other } = parentFixture();
    c.layers[0]!.parentId = other.id;
    other.parentId = parent.id;
    const s = useProjectStore.getState();
    s.loadProject(project);
    expect(sharedParent(row)).toBeUndefined();
    expect(canSetLayerGroupParent(active(), row, null)).toBe(false);
    s.setLayerGroupParent(row, parent.id);
    expect(active().layers.map((layer) => layer.parentId)).toEqual([
      other.id,
      parent.id,
      c.layers[3]!.id,
      parent.id,
      null,
      parent.id,
    ]);
    expect(sharedParent(row)).toBeUndefined();
    const linked = active();
    expect(() => s.setLayerGroupParent(row, null)).toThrow(/shared external parent/);
    expect(active()).toBe(linked);
  });

  it('keeps clipping and existing transform inheritance after save and reopen', async () => {
    const { project, row, c, parent } = parentFixture();
    const s = useProjectStore.getState();
    s.loadProject(project);
    s.setTransformChildren(parent.id, true, 0);
    s.setLayerClipChildren(parent.id, true);
    s.setLayerGroupParent(row, parent.id);
    const expected = compileDescriptor(active());
    expect(expected.layers[0]).toMatchObject({
      transformParentId: parent.id,
      clipParentId: parent.id,
    });
    expect(expected.layers[2]).toMatchObject({
      transformParentId: c.layers[3]!.id,
      clipParentId: null,
    });
    const saved = useProjectStore.getState().project;
    const set = createProjectSet('Scoreboard', saved);
    const opened = await openProjectSetArchive(
      await (await createProjectSetArchive(set)).arrayBuffer(),
    );
    const resolved = resolveProjectSetTemplate(opened, opened.templates[0]!.id);
    for (const version of [JSON.parse(JSON.stringify(saved)), resolved]) {
      s.loadProject(version);
      expect(sharedParent(row)).toBe(parent.id);
      expect(compileDescriptor(active()).layers).toEqual(expected.layers);
      expect(validateProject(useProjectStore.getState().project).errors).toEqual([]);
    }
  });

  it('rejects missing groups or targets, cycles, locked members and modifier conflicts atomically', () => {
    const { project, row, c, parent, other } = parentFixture();
    other.parentId = c.layers[2]!.id;
    const s = useProjectStore.getState();
    s.loadProject(project);
    const reject = (id: string, target: string | null, message: RegExp) => {
      resetHistory();
      const before = active();
      expect(canSetLayerGroupParent(before, id, target)).toBe(false);
      expect(() => runDiscreteHistoryStep(() => s.setLayerGroupParent(id, target))).toThrow(
        message,
      );
      expect(active()).toBe(before);
      expect(getHistorySnapshot().past).toHaveLength(0);
    };
    reject('missing', parent.id, /existing layer group/);
    reject(row, 'missing', /existing parent layer/);
    reject(row, null, /shared external parent/);
    reject(row, c.layers[1]!.id, /itself/);
    reject(row, other.id, /descendant/);
    s.toggleLayerLock(c.layers[2]!.id);
    reject(row, parent.id, /Unlock/);
    s.toggleLayerLock(c.layers[2]!.id);
    s.setLayerAutoLayout(parent.id, { direction: 'vertical' });
    reject(row, parent.id, /conflicting Auto Layout/);
  });

  it('rejects a clip parent outside a runtime collection prototype', () => {
    const { project, c, badge, parent } = parentFixture();
    const field = createFieldDefinition('array', { key: 'rows', constraints: { maxItems: 5 } });
    c.dataFields.push(field);
    c.runtimeCollections.push({
      id: 'cards',
      name: 'Cards',
      fieldId: field.id,
      prototypeLayerIds: layerGroupMembers(c, badge).map((layer) => layer.id),
      offsetPerItem: { x: 0, y: 100 },
      capacity: 5,
      overflow: 'truncate',
    });
    parent.clipChildren = true;
    const s = useProjectStore.getState();
    s.loadProject(project);
    expect(canSetLayerGroupParent(active(), badge, parent.id)).toBe(false);
    expect(() => s.setLayerGroupParent(badge, parent.id)).toThrow(/inside the prototype/);
    expect(sharedParent(badge)).toBeNull();
  });
});
