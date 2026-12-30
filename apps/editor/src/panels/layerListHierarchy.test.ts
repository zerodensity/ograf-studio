import { describe, expect, it } from 'vitest';
import {
  createProject,
  createLayerGroup,
  updateLayerGroup,
  createLayerOfKind,
  type Composition,
  layerGroupRows,
  moveLayerItems,
} from '@ograf-editor/scene-model';
import {
  canAssignLayerParent,
  hierarchyDropIntent,
  layerDropIntent,
  layerListRows,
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

function rows(c: Composition, ...collapsed: string[]) {
  return layerListRows(
    layerGroupRows(c, true),
    new Map(c.layers.map((layer) => [layer.id, layer])),
    new Set(collapsed),
  );
}

function outline(c: Composition, ...collapsed: string[]) {
  return rows(c, ...collapsed).map(
    (row) => '  '.repeat(row.depth) + (row.kind === 'group' ? row.group.name : row.layer.name),
  );
}

function cardExample() {
  const c = createProject().compositions[0]!;
  const layer = (name: string, parentId: string | null = null) => ({
    ...createLayerOfKind('rectangle'),
    id: name,
    name,
    parentId,
  });
  c.layers = [
    layer('Other'),
    layer('Main Bar'),
    layer('Headline', 'Main Bar'),
    layer('Glint', 'Main Bar'),
    layer('Photo Frame', 'Main Bar'),
    layer('Photo Image', 'Photo Frame'),
    layer('Kicker Tab', 'Main Bar'),
    layer('Kicker Text', 'Kicker Tab'),
  ];
  const photo = createLayerGroup(c, ['Photo Frame', 'Photo Image'], 'Photo');
  const card = createLayerGroup(
    c,
    ['Photo Frame', 'Photo Image', 'Kicker Tab', 'Kicker Text'],
    'Card',
  );
  return { c, card, photo };
}

describe('Layers hierarchy presentation', () => {
  it('displays a shared parent first and keeps nested folders intact in either stack order', () => {
    const { c } = cardExample();
    const original = structuredClone(c);
    expect(outline(c)).toEqual([
      'Main Bar',
      '  Card',
      '    Kicker Tab',
      '      Kicker Text',
      '    Photo',
      '      Photo Frame',
      '        Photo Image',
      '  Glint',
      '  Headline',
      'Other',
    ]);
    expect(
      rows(c)
        .filter((row) => row.hasChildren && row.kind === 'layer')
        .map((row) => row.kind === 'layer' && row.layer.id),
    ).toEqual(['Main Bar', 'Kicker Tab', 'Photo Frame']);
    expect(rows(c).every((row) => row.externalParentId === null)).toBe(true);
    expect(c).toEqual(original);
    c.layers.reverse();
    expect(outline(c)).toEqual([
      'Other',
      'Main Bar',
      '  Headline',
      '  Glint',
      '  Card',
      '    Photo',
      '      Photo Frame',
      '        Photo Image',
      '    Kicker Tab',
      '      Kicker Text',
    ]);
  });

  it('folds layer subtrees without changing the project or losing nested disclosures', () => {
    const { c, photo, card } = cardExample();
    updateLayerGroup(c, photo, { collapsed: true });
    const original = structuredClone(c);
    expect(outline(c, 'Main Bar', 'Kicker Tab')).toEqual(['Main Bar', 'Other']);
    expect(outline(c, 'Kicker Tab')).toEqual([
      'Main Bar',
      '  Card',
      '    Kicker Tab',
      '    Photo',
      '  Glint',
      '  Headline',
      'Other',
    ]);
    expect(outline(c)).toContain('      Kicker Text');
    expect(c).toEqual(original);
    updateLayerGroup(c, card, { collapsed: true });
    expect(outline(c)).toEqual(['Main Bar', '  Card', '  Glint', '  Headline', 'Other']);
    expect(rows(c).find((r) => r.kind === 'group')).toMatchObject({
      layerIds: ['Kicker Text', 'Kicker Tab', 'Photo Image', 'Photo Frame'],
    });
  });

  it('keeps mixed groups together and labels parent links across folders', () => {
    const { c } = cardExample();
    c.layers.find((l) => l.id === 'Photo Frame')!.parentId = 'Other';
    const visible = rows(c, 'Main Bar');
    expect(visible[0]).toMatchObject({ kind: 'group', depth: 0, externalParentId: undefined });
    expect(visible.find((r) => r.kind === 'layer' && r.layer.id === 'Kicker Tab')).toMatchObject({
      depth: 1,
      externalParentId: 'Main Bar',
    });
    expect(visible.find((r) => r.kind === 'group' && r.group.name === 'Photo')).toMatchObject({
      depth: 1,
      externalParentId: 'Other',
    });
    expect(outline(c, 'Main Bar')).toEqual([
      'Card',
      '  Kicker Tab',
      '    Kicker Text',
      '  Photo',
      '    Photo Frame',
      '      Photo Image',
      'Main Bar',
      'Other',
    ]);
  });

  it('shows every layer once even with missing or cyclic parent links', () => {
    const c = createProject().compositions[0]!;
    c.layers = hierarchy.map((link) => ({ ...createLayerOfKind('text'), ...link, name: link.id }));
    c.layers[0]!.parentId = 'grandchild';
    c.layers[3]!.parentId = 'removed';
    expect(
      outline(c)
        .map((name) => name.trim())
        .sort(),
    ).toEqual(c.layers.map((l) => l.id).sort());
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
    const depths = rows(c).flatMap((row) =>
      row.kind === 'layer' ? [[row.layer.id, row.depth]] : [],
    );
    expect(depths).toEqual([
      ['sibling', 1],
      ['root', 2],
      ['child', 3],
      ['grandchild', 4],
    ]);
    expect(c.layers.map((l) => l.id)).toEqual(order);
  });

  it('ends parent guides at the last visible direct child', () => {
    const { c } = cardExample();
    const visible = rows(c, 'Kicker Tab');
    const guides = layerBranchGuides(visible);
    expect(guides.map((path) => path.length)).toEqual(visible.map((row) => row.depth));
    expect(guides[1]![0]!.lastChild).toBe(outline(c, 'Kicker Tab').indexOf('  Headline'));
    expect(guides[2]![1]!.lastChild).toBe(outline(c, 'Kicker Tab').indexOf('    Photo'));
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
