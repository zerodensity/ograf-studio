import { describe, expect, it } from 'vitest';
import {
  createProject,
  createLayerGroup,
  updateLayerGroup,
  createLayerOfKind,
  layerGroupRows,
  moveLayerItems,
} from '@ograf-editor/scene-model';
import {
  canAssignLayerParent,
  hierarchyDropIntent,
  layerDropIntent,
  layerIndentDepth,
  layerBranchGuides,
  layerScrollVelocity,
  type LayerRelationship,
} from './layerListHierarchy';

const hierarchy: LayerRelationship[] = [
  { id: 'root', parentId: null },
  { id: 'child', parentId: 'root' },
  { id: 'grandchild', parentId: 'child' },
  { id: 'sibling', parentId: null },
];

describe('Layers hierarchy presentation', () => {
  it('derives indentation from the complete parent chain', () => {
    const byId = new Map(hierarchy.map((layer) => [layer.id, layer]));
    expect(layerIndentDepth(byId, 'root')).toBe(0);
    expect(layerIndentDepth(byId, 'child')).toBe(1);
    expect(layerIndentDepth(byId, 'grandchild')).toBe(2);
  });

  it('ends each folder guide on the last direct child, including expanded folders', () => {
    const c = createProject().compositions[0]!;
    const top = createLayerOfKind('text');
    const a = createLayerOfKind('rectangle');
    const b = createLayerOfKind('ellipse');
    const outside = createLayerOfKind('text');
    c.layers = [outside, b, a, top];
    const inner = createLayerGroup(c, [a.id, b.id], 'Inside');
    const outer = createLayerGroup(c, [top.id, a.id, b.id], 'Outside');
    updateLayerGroup(c, inner, { color: '#d38c52' });
    updateLayerGroup(c, outer, { color: '#56a3e1' });
    // Outside, top, Inside, a, b, outside the hierarchy.
    const paths = layerBranchGuides(layerGroupRows(c));
    expect(paths.map((path) => path.length)).toEqual([0, 1, 1, 2, 2, 0]);
    expect(paths[3]).toEqual([
      { color: '#56a3e1', lastChild: 2 },
      { color: '#d38c52', lastChild: 4 },
    ]);
    updateLayerGroup(c, inner, { collapsed: true });
    expect(
      layerBranchGuides(layerGroupRows(c)).map((path) => path.map((branch) => branch.lastChild)),
    ).toEqual([[], [2], [2], []]);
  });

  it('preserves every local parent level inside nested folders without changing paint order', () => {
    const c = createProject().compositions[0]!;
    c.layers = hierarchy.map((link) => ({ ...createLayerOfKind('text'), ...link }));
    const order = c.layers.map((l) => l.id);
    createLayerGroup(c, ['root', 'child', 'grandchild'], 'Inner');
    createLayerGroup(c, order, 'Outer');
    const layers = new Map(c.layers.map((l) => [l.id, l]));
    const depths = layerGroupRows(c).flatMap((row) =>
      row.kind === 'layer'
        ? [[row.layer.id, row.depth, layerIndentDepth(layers, row.layer.id)]]
        : [],
    );
    expect(depths).toEqual([
      ['sibling', 1, 0],
      ['grandchild', 2, 2],
      ['child', 2, 1],
      ['root', 2, 0],
    ]);
    expect(c.layers.map((l) => l.id)).toEqual(order);
  });

  it('stops indentation at the folder boundary and retains the local parent chain', () => {
    const layers = new Map(
      hierarchy.map((layer) => [
        layer.id,
        { ...layer, groupId: layer.id === 'root' ? 'other' : 'team' },
      ]),
    );
    expect(layerIndentDepth(layers, 'child')).toBe(0);
    expect(layerIndentDepth(layers, 'grandchild')).toBe(1);
    expect(layerIndentDepth(layers, 'sibling')).toBe(0);
  });

  it('classifies row edges as reorder zones and its centre as parenting', () => {
    expect(layerDropIntent(101, 100, 40)).toBe('before');
    expect(layerDropIntent(120, 100, 40)).toBe('parent');
    expect(layerDropIntent(139, 100, 40)).toBe('after');
  });

  it('maps the panel order back to paint order for before and after drops', () => {
    const composition = createProject().compositions[0]!;
    const back = createLayerOfKind('rectangle'),
      middle = createLayerOfKind('ellipse'),
      front = createLayerOfKind('path');
    composition.layers = [back, middle, front];
    const order = () =>
      layerGroupRows(composition).map((row) =>
        row.kind === 'layer' ? row.layer.id : row.group.id,
      );
    moveLayerItems(composition, [{ layerId: back.id }], 'before', { layerId: front.id });
    expect(order()).toEqual([back.id, front.id, middle.id]);
    moveLayerItems(composition, [{ layerId: back.id }], 'after', { layerId: middle.id });
    expect(order()).toEqual([front.id, middle.id, back.id]);
  });

  it('nests on group centers, parents on layer centers and reorders on edges', () => {
    for (const source of ['layer', 'group', 'selection'] as const) {
      expect(hierarchyDropIntent(101, 100, 40, 'group', source)).toBe('before');
      expect(hierarchyDropIntent(120, 100, 40, 'group', source)).toBe('inside');
      expect(hierarchyDropIntent(139, 100, 40, 'group', source)).toBe('after');
      expect(hierarchyDropIntent(109, 100, 40, 'layer', source)).toBe('before');
      expect(hierarchyDropIntent(131, 100, 40, 'layer', source)).toBe('after');
    }
    expect(hierarchyDropIntent(120, 100, 40, 'layer', 'layer')).toBe('parent');
    expect(hierarchyDropIntent(120, 100, 40, 'layer', 'group')).toBe('parent');
    expect(hierarchyDropIntent(115, 100, 40, 'layer', 'selection')).toBe('before');
    expect(hierarchyDropIntent(125, 100, 40, 'layer', 'selection')).toBe('after');
  });

  it('scrolls faster near either panel edge and stops outside or in the middle', () => {
    expect(layerScrollVelocity(100, 100, 240)).toBeLessThan(layerScrollVelocity(125, 100, 240));
    expect(layerScrollVelocity(125, 100, 240)).toBeLessThan(0);
    expect(layerScrollVelocity(315, 100, 240)).toBeGreaterThan(0);
    expect(layerScrollVelocity(340, 100, 240)).toBe(-layerScrollVelocity(100, 100, 240));
    for (const y of [99, 144, 220, 300, 341]) expect(layerScrollVelocity(y, 100, 240)).toBe(0);
    expect(layerScrollVelocity(12, 0, 40)).toBe(0);
    expect(layerScrollVelocity(0, 0, 0)).toBe(0);
  });

  it('rejects self-parenting, descendant cycles, and already-cyclic targets', () => {
    expect(canAssignLayerParent(hierarchy, 'sibling', 'root')).toBe(true);
    expect(canAssignLayerParent(hierarchy, 'root', 'root')).toBe(false);
    expect(canAssignLayerParent(hierarchy, 'root', 'grandchild')).toBe(false);
    expect(
      canAssignLayerParent(
        [
          { id: 'a', parentId: 'b' },
          { id: 'b', parentId: 'a' },
          { id: 'c', parentId: null },
        ],
        'c',
        'a',
      ),
    ).toBe(false);
  });
});
