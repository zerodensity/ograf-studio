import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createLayerGroup,
  createLayerOfKind,
  updateLayerGroup,
  type Composition,
  type TimelineFolder,
} from '@ograf-editor/scene-model';
import { buildTimelineEntries, type TimelineEntry } from './timelineFolders';

const names = (rows: TimelineEntry[]) =>
  rows.map((row) =>
    row.kind === 'folder' ? 'folder' : row.kind === 'group' ? row.group.name : row.layer.id,
  );

const folders = (composition: Composition, ...collapsed: string[]) =>
  buildTimelineEntries(composition, {
    organization: 'folders',
    collapsedFolderIds: new Set(collapsed),
  });

function cardExample() {
  const composition = createComposition();
  const layer = (id: string, parentId: string | null = null) => ({
    ...createLayerOfKind('rectangle'),
    id,
    name: id,
    parentId,
  });
  composition.layers = [
    layer('Main Bar'),
    layer('Headline', 'Main Bar'),
    layer('Glint', 'Main Bar'),
    layer('Photo Frame', 'Main Bar'),
    layer('Photo Image', 'Photo Frame'),
    layer('Kicker Tab', 'Main Bar'),
    layer('Kicker Text', 'Kicker Tab'),
    layer('Live Badge'),
  ];
  const photo = createLayerGroup(composition, ['Photo Frame', 'Photo Image'], 'Photo');
  createLayerGroup(
    composition,
    ['Photo Frame', 'Photo Image', 'Kicker Tab', 'Kicker Text'],
    'Card',
  );
  composition.layout.timelineFolders = [
    {
      id: 'live',
      name: 'Kicker & Live',
      color: '#5588aa',
      layerIds: ['Live Badge', 'Kicker Tab', 'Kicker Text'],
    },
    {
      id: 'bar',
      name: 'Headline Bar',
      color: '#aa8855',
      layerIds: ['Main Bar', 'Headline', 'Glint'],
    },
    {
      id: 'portrait',
      name: 'Portrait',
      color: '#8855aa',
      layerIds: ['Photo Frame', 'Photo Image'],
    },
  ];
  return { composition, photo };
}

describe('Timeline hierarchy', () => {
  it('defaults to the parent tree even when Card spans custom folders', () => {
    const { composition } = cardExample();
    const before = structuredClone(composition);
    const rows = buildTimelineEntries(composition);
    expect(names(rows)).toEqual([
      'Live Badge',
      'Main Bar',
      'Card',
      'Kicker Tab',
      'Kicker Text',
      'Photo',
      'Photo Frame',
      'Photo Image',
      'Glint',
      'Headline',
    ]);
    expect(rows.map((r) => (r.kind === 'folder' ? null : r.depth))).toEqual([
      0, 0, 1, 2, 3, 2, 3, 4, 1, 1,
    ]);
    expect(names(rows.filter((r) => r.kind === 'layer' && r.hasChildren))).toEqual([
      'Main Bar',
      'Kicker Tab',
      'Photo Frame',
    ]);
    const custom = folders(composition);
    expect(names(custom).filter((n) => n === 'Card')).toHaveLength(2);
    expect(
      custom
        .filter((r) => r.kind === 'layer')
        .map((r) => r.kind === 'layer' && r.layer.id)
        .sort(),
    ).toEqual(composition.layers.map((l) => l.id).sort());
    expect(composition).toEqual(before);
  });

  it('keeps parent folds, group folds and custom folder folds independent', () => {
    const { composition, photo } = cardExample();
    updateLayerGroup(composition, photo, { collapsed: true });
    const before = structuredClone(composition);
    const collapsedParentIds = new Set(['Main Bar', 'Kicker Tab']);
    const collapsedFolderIds = new Set(['bar']);
    const args = { collapsedParentIds, collapsedFolderIds };
    expect(names(buildTimelineEntries(composition, args))).toEqual(['Live Badge', 'Main Bar']);
    const custom = names(buildTimelineEntries(composition, { ...args, organization: 'folders' }));
    expect(custom).not.toContain('Main Bar');
    expect(custom).toContain('Kicker Text');
    collapsedParentIds.delete('Main Bar');
    expect(names(buildTimelineEntries(composition, args))).toEqual([
      'Live Badge',
      'Main Bar',
      'Card',
      'Kicker Tab',
      'Photo',
      'Glint',
      'Headline',
    ]);
    expect(composition).toEqual(before);
  });
});

describe('timeline group row ordering', () => {
  it('groups rows without mutating layer paint order and collapses only the UI rows', () => {
    const back = { ...createLayerOfKind('rectangle'), id: 'back', name: 'Back' };
    const label = { ...createLayerOfKind('text'), id: 'label', name: 'Label' };
    const icon = { ...createLayerOfKind('ellipse'), id: 'icon', name: 'Icon' };
    const topToBottom = [icon, label, back];
    const folders: TimelineFolder[] = [
      { id: 'day', name: 'Day', color: '#7c6cff', layerIds: ['back', 'icon'] },
    ];

    const composition = createComposition();
    composition.layers = [...topToBottom].reverse();
    composition.layout.timelineFolders = folders;
    const expanded = buildTimelineEntries(composition, { organization: 'folders' });
    expect(names(expanded)).toEqual(['folder', 'icon', 'back', 'label']);
    expect(composition.layers.map((layer) => layer.id)).toEqual(['back', 'label', 'icon']);

    const collapsed = buildTimelineEntries(composition, {
      organization: 'folders',
      collapsedFolderIds: new Set(['day']),
    });
    expect(names(collapsed)).toEqual(['folder', 'label']);
  });

  it('uses the same nested layer group IDs, order, and collapse state in gutter and track rows', () => {
    const composition = createComposition();
    composition.layers = ['score', 'logo', 'clock'].map((id) => ({
      ...createLayerOfKind('text'),
      id,
      groupId: id === 'clock' ? 'all' : 'team',
    }));
    const team = {
      id: 'team',
      name: 'Team',
      color: '#507799',
      parentGroupId: 'all',
      collapsed: false,
    };
    const all = {
      id: 'all',
      name: 'Match',
      color: '#116699',
      parentGroupId: null,
      collapsed: false,
    };
    composition.layout.layerGroups = [all, team];
    const rows = () => folders(composition);
    expect(names(rows())).toEqual(['Match', 'clock', 'Team', 'logo', 'score']);
    expect(rows().map((row) => (row.kind === 'folder' ? null : row.depth))).toEqual([
      0, 1, 1, 2, 2,
    ]);
    team.collapsed = true;
    expect(names(rows())).toEqual(['Match', 'clock', 'Team']);
    all.collapsed = true;
    expect(names(rows())).toEqual(['Match']);
    expect(composition.layers.map((layer) => layer.id)).toEqual(['score', 'logo', 'clock']);
  });

  it('keeps each track once when a timeline folder contains only part of a layer group', () => {
    const composition = createComposition();
    composition.layers = ['score', 'logo', 'clock'].map((id) => ({
      ...createLayerOfKind('text'),
      id,
      groupId: 'team',
    }));
    composition.layout.layerGroups = [
      { id: 'team', name: 'Team', color: '#507799', parentGroupId: null, collapsed: false },
    ];
    composition.layout.timelineFolders = [
      { id: 'day', name: 'Day', color: '#888888', layerIds: ['clock', 'logo'] },
    ];
    const rows = folders(composition);
    expect(names(rows)).toEqual(['folder', 'Team', 'clock', 'logo', 'Team', 'score']);
    expect(rows.filter((row) => row.kind === 'group').map((row) => row.folderId)).toEqual([
      'day',
      undefined,
    ]);
    expect(names(folders(composition, 'day'))).toEqual(['folder', 'Team', 'score']);
  });
});
