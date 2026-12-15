import { describe, it, expect } from 'vitest';
import {
  createLayerOfKind,
  createProject,
  createLayerVisualRule,
  createLayerGroup,
  updateLayerGroup,
  dissolveLayerGroup,
  getLayerGroups,
  layerGroupErrors,
  layerGroupRows,
  layerGroupMembers,
  exactLayerGroup,
  moveLayerItems,
  migrateProject,
  type Composition,
} from './index';

function setup(count = 6) {
  const project = createProject();
  const c = project.compositions[0]!;
  c.layers = Array.from({ length: count }, (_, i) => ({
    ...createLayerOfKind('rectangle'),
    id: 'l' + (count - i),
  }));
  return { c, project };
}
const order = (c: Composition) => [...c.layers].reverse().map((l) => l.id);
const layer = (id: number) => ({ layerId: 'l' + id });
const group = (groupId: string) => ({ groupId });

describe('layer group hierarchy', () => {
  it('moves Match 12 before Match 2 in one operation and retains the child order and parent transforms', () => {
    const { c } = setup(60);
    const before = order(c);
    const matchIds = Array.from({ length: 12 }, (_, i) =>
      createLayerGroup(c, before.slice(i * 5, i * 5 + 5), 'Match ' + (i + 1)),
    );
    c.layers[0]!.parentId = c.layers[1]!.id;
    const poses = new Map(c.layers.map((l) => [l.id, [l.parentId, l.keyframes]]));
    moveLayerItems(c, [group(matchIds[11]!)], 'before', group(matchIds[1]!));
    expect(order(c)).toEqual([...before.slice(0, 5), ...before.slice(55), ...before.slice(5, 55)]);
    for (const l of c.layers) expect([l.parentId, l.keyframes]).toEqual(poses.get(l.id));
    moveLayerItems(c, [group(matchIds[11]!)], 'up');
    expect(order(c).slice(0, 5)).toEqual(before.slice(55));
    moveLayerItems(c, [group(matchIds[11]!)], 'down');
    expect(order(c).slice(0, 5)).toEqual(before.slice(0, 5));
  });
  it('wraps legacy groups without flattening their IDs or restacking interleaved layers', () => {
    const { c, project } = setup();
    for (const l of c.layers) l.groupId = ['l1', 'l3'].includes(l.id) ? 'legacy' : null;
    const saved = JSON.stringify(project);
    expect(getLayerGroups(c)).toHaveLength(1);
    expect(JSON.stringify(project)).toBe(saved);
    const before = order(c);
    const second = createLayerGroup(c, ['l4', 'l5'], 'Team B');
    const outer = createLayerGroup(c, ['l1', 'l3', 'l4', 'l5'], 'Fixture');
    expect(order(c)).toEqual(before);
    expect(
      getLayerGroups(c)
        .filter((g) => g.parentGroupId === outer)
        .map((g) => g.id),
    ).toEqual(['legacy', second]);
    expect(exactLayerGroup(c, ['l5', 'l4', 'l3', 'l1'])).toBe(outer);
    updateLayerGroup(c, outer, { collapsed: true, color: '#d53881', name: 'Semi-final' });
    const reopened = migrateProject(JSON.parse(JSON.stringify(project))).compositions[0]!;
    expect(
      layerGroupRows(reopened).map((r) => (r.kind === 'group' ? r.group.name : r.layer.id)),
    ).toEqual(['Semi-final', 'l2', 'l6']);
    expect(getLayerGroups(reopened).find((g) => g.id === outer)).toMatchObject({
      color: '#d53881',
      collapsed: true,
    });
    dissolveLayerGroup(reopened, outer);
    expect(order(reopened)).toEqual(before);
    expect(getLayerGroups(reopened).every((g) => g.parentGroupId === null)).toBe(true);
  });
  it('moves a multi-selection into a group and out without disturbing unrelated layers', () => {
    const { c } = setup();
    const target = createLayerGroup(c, ['l2', 'l3'], 'Home');
    moveLayerItems(c, [layer(6), layer(4)], 'inside', group(target));
    expect(order(c)).toEqual(['l1', 'l2', 'l3', 'l4', 'l6', 'l5']);
    expect(layerGroupMembers(c, target).map((l) => l.id)).toEqual(['l6', 'l4', 'l3', 'l2']);
    moveLayerItems(c, [layer(3)], 'out');
    expect(order(c)).toEqual(['l1', 'l2', 'l4', 'l6', 'l3', 'l5']);
    expect(c.layers.find((l) => l.id === 'l3')!.groupId).toBeNull();
    moveLayerItems(c, [layer(1)], 'after', layer(4));
    expect(c.layers.find((l) => l.id === 'l1')!.groupId).toBe(target);
    moveLayerItems(c, [layer(1)], 'root');
    expect(order(c).at(-1)).toBe('l1');
  });
  it('rejects cycles, missing destinations and locked moves without partial edits', () => {
    const { c } = setup();
    const parent = createLayerGroup(c, ['l1', 'l2']);
    const child = createLayerGroup(c, ['l3', 'l4']);
    moveLayerItems(c, [group(child)], 'inside', group(parent));
    updateLayerGroup(c, parent, { locked: true });
    const locked = structuredClone(c);
    expect(() => moveLayerItems(c, [group(child)], 'root')).toThrow(/Unlock/);
    expect(c).toEqual(locked);
    updateLayerGroup(c, parent, { locked: false });
    const unmodified = structuredClone(c);
    expect(() => moveLayerItems(c, [group(parent)], 'inside', group(child))).toThrow(/itself/);
    expect(() => moveLayerItems(c, [group(parent)], 'before', layer(3))).toThrow(/itself/);
    expect(() => moveLayerItems(c, [group(parent)], 'before', layer(77))).toThrow(/not found/);
    expect(c).toEqual(unmodified);
    moveLayerItems(c, [group(child)], 'out');
    expect(getLayerGroups(c).every((g) => !g.parentGroupId)).toBe(true);
  });
  it('restores mixed visibility and lock states after group controls and save/reopen', () => {
    const { c, project } = setup(3);
    c.layers[0]!.isLocked = true;
    c.layers[1]!.isVisible = false;
    const id = createLayerGroup(c, ['l1', 'l2', 'l3']);
    updateLayerGroup(c, id, { visible: false, locked: true });
    expect(c.layers.every((l) => !l.isVisible && l.isLocked)).toBe(true);
    const restored = migrateProject(project).compositions[0]!;
    updateLayerGroup(restored, id, { visible: true, locked: false });
    expect(restored.layers.map((l) => [l.isVisible, l.isLocked])).toEqual([
      [true, true],
      [false, false],
      [true, false],
    ]);
  });
  it('keeps group rules on surviving members and remaps explicit ID changes', () => {
    const { c } = setup(3);
    const a = createLayerGroup(c, ['l1', 'l2', 'l3']);
    c.layers[0]!.visualRules = [
      createLayerVisualRule({
        trigger: 'click',
        hostGroupId: a,
        actions: [{ type: 'toggle-visibility', targetGroupId: a }],
      }),
    ];
    moveLayerItems(c, [layer(3)], 'out');
    expect(c.layers.find((l) => l.id === 'l3')?.visualRules).toEqual([]);
    createLayerGroup(c, ['l1', 'l2'], 'Result', 'updated');
    expect(c.layers.flatMap((l) => l.visualRules ?? [])).toMatchObject([
      { hostGroupId: 'updated', actions: [{ targetGroupId: 'updated' }] },
    ]);
  });
  it('keeps an existing Rule target when a nested parent would lose its last direct member', () => {
    const { c } = setup(5);
    const outer = createLayerGroup(c, ['l1', 'l2'], 'Outer');
    const inner = createLayerGroup(c, ['l3', 'l4'], 'Inner');
    c.layers[0]!.visualRules = [
      createLayerVisualRule({
        name: 'Flash',
        trigger: 'click',
        actions: [{ type: 'toggle-visibility', targetGroupId: outer }],
      }),
    ];
    moveLayerItems(c, [group(inner)], 'inside', group(outer));
    moveLayerItems(c, [layer(1)], 'inside', group(inner));
    const before = structuredClone(c);
    expect(() => moveLayerItems(c, [layer(2)], 'inside', group(inner))).toThrow(/Retarget.*Flash/);
    expect(c).toEqual(before);
  });
  it('preserves manual visibility while moving between visible and hidden groups', () => {
    const { c } = setup(5);
    const parent = createLayerGroup(c, ['l1', 'l2']);
    const child = createLayerGroup(c, ['l3', 'l4']);
    c.layers.find((l) => l.id === 'l3')!.isVisible = false;
    updateLayerGroup(c, parent, { visible: false });
    moveLayerItems(c, [group(child)], 'inside', group(parent));
    expect(layerGroupMembers(c, parent).every((l) => !l.isVisible)).toBe(true);
    moveLayerItems(c, [group(child)], 'out');
    expect(
      layerGroupMembers(c, child)
        .filter((l) => l.isVisible)
        .map((l) => l.id),
    ).toEqual(['l4']);
    expect(layerGroupMembers(c, parent).every((l) => !l.isVisible)).toBe(true);
  });
  it('rejects malformed hierarchy metadata', () => {
    const { c } = setup(2);
    const id = createLayerGroup(c, ['l1', 'l2']);
    const g = c.layout.layerGroups![0]!;
    expect(layerGroupErrors(c)).toEqual([]);
    g.parentGroupId = id;
    expect(layerGroupErrors(c)[0]).toMatch(/Circular/);
    g.parentGroupId = 'missing';
    expect(layerGroupErrors(c)[0]).toMatch(/Missing parent/);
    g.parentGroupId = null;
    c.layout.layerGroups!.push({ ...g });
    expect(layerGroupErrors(c)[0]).toMatch(/Duplicate/);
    expect(() => updateLayerGroup(c, id, { name: ' ' })).toThrow(/group name/);
  });
});
