import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createLayerOfKind,
  type TimelineFolder,
} from '@ograf-editor/scene-model';
import { buildTimelineEntries, type TimelineEntry } from './timelineFolders';

const names = (rows: TimelineEntry[]) =>
  rows.map((row) =>
    row.kind === 'folder' ? 'folder' : row.kind === 'group' ? row.group.name : row.layer.id,
  );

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
    const expanded = buildTimelineEntries(composition, new Set());
    expect(names(expanded)).toEqual(['folder', 'icon', 'back', 'label']);
    expect(composition.layers.map((layer) => layer.id)).toEqual(['back', 'label', 'icon']);

    const collapsed = buildTimelineEntries(composition, new Set(['day']));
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
    const rows = () => buildTimelineEntries(composition, new Set());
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
    const rows = buildTimelineEntries(composition, new Set());
    expect(names(rows)).toEqual(['folder', 'Team', 'clock', 'logo', 'Team', 'score']);
    expect(rows.filter((row) => row.kind === 'group').map((row) => row.folderId)).toEqual([
      'day',
      undefined,
    ]);
    expect(names(buildTimelineEntries(composition, new Set(['day'])))).toEqual([
      'folder',
      'Team',
      'score',
    ]);
  });
});
