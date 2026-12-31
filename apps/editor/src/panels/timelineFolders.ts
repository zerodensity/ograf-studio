import {
  layerGroupRows,
  type Composition,
  type Layer,
  type LayerGroupRow,
  type TimelineFolder,
} from '@ograf-editor/scene-model';
import { layerListRows, type LayerListRow } from './layerListHierarchy';

export type TimelineOrganization = 'hierarchy' | 'folders';
export type TimelineEntry =
  | { kind: 'folder'; folder: TimelineFolder }
  | (LayerGroupRow & { folderId?: string } & Partial<
        Pick<LayerListRow, 'hasChildren' | 'externalParentId'>
      >);

interface TimelineRowOptions {
  organization?: TimelineOrganization;
  collapsedParentIds?: ReadonlySet<string>;
  collapsedFolderIds?: ReadonlySet<string>;
  layersById?: ReadonlyMap<string, Layer>;
}

/** Both the label gutter and the keyframe grid consume this exact row order. */
export function buildTimelineEntries(
  composition: Composition,
  options: TimelineRowOptions = {},
): TimelineEntry[] {
  if (options.organization === 'folders')
    return folderEntries(composition, options.collapsedFolderIds ?? new Set());
  return layerListRows(
    layerGroupRows(composition, true),
    options.layersById ?? new Map(composition.layers.map((layer) => [layer.id, layer])),
    options.collapsedParentIds ?? new Set(),
  );
}

/**
 * Timeline folders are an independent view of the layer stack. A group spanning folders
 * has a header in each, sharing one selection and disclosure. Each layer has just one track.
 */
function folderEntries(
  composition: Composition,
  collapsedFolderIds: ReadonlySet<string>,
): TimelineEntry[] {
  const rows = layerGroupRows(composition);
  const folders = composition.layout.timelineFolders;
  if (!folders.length) return rows;
  const folderByLayerId = new Map<string, TimelineFolder>();
  for (const folder of folders) {
    for (const layerId of folder.layerIds) folderByLayerId.set(layerId, folder);
  }

  // Use the first row of each folder or unfiled subtree for its position in the gutter.
  const blocks = new Map<string, TimelineEntry[]>();
  let subtree = '';
  for (const row of rows) {
    if (row.depth === 0)
      subtree = row.kind === 'layer' ? 'layer:' + row.layer.id : 'group:' + row.group.id;
    const owners =
      row.kind === 'layer'
        ? [folderByLayerId.get(row.layer.id)]
        : new Set(row.layerIds.map((id) => folderByLayerId.get(id)));
    for (const folder of owners) {
      const key = folder ? 'folder:' + folder.id : subtree;
      let block = blocks.get(key);
      if (!block) {
        block = folder ? [{ kind: 'folder', folder }] : [];
        blocks.set(key, block);
      }
      if (folder && collapsedFolderIds.has(folder.id)) continue;
      block.push(folder ? { ...row, folderId: folder.id, depth: row.depth + 1 } : row);
    }
  }
  return [...blocks.values()].flat();
}
