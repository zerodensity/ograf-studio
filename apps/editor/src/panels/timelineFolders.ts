import {
  layerGroupRows,
  type Composition,
  type LayerGroupRow,
  type TimelineFolder,
} from '@ograf-editor/scene-model';

export type TimelineEntry =
  { kind: 'folder'; folder: TimelineFolder } | (LayerGroupRow & { folderId?: string });

/**
 * Timeline folders are an independent view of the layer stack. A group spanning folders
 * has a header in each, sharing one selection and disclosure. Each layer has just one track.
 */
export function buildTimelineEntries(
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
