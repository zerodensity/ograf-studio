import type { LayerGroupRow } from '@ograf-editor/scene-model';

interface LayerBranch {
  color: string;
  lastChild: number;
}

/** The visible stack is in preorder. End each guide at its last direct child,
 * even if that child is an expanded folder with more descendants below it. */
export function layerBranchGuides(rows: readonly LayerGroupRow[]) {
  const path: LayerBranch[] = [];
  return rows.map((row, index) => {
    path.length = row.depth;
    const parent = path.at(-1);
    if (parent) parent.lastChild = index;
    const guides = path.slice();
    if (row.kind === 'group') path.push({ color: row.group.color, lastChild: index });
    return guides;
  });
}

export interface LayerRelationship {
  id: string;
  parentId: string | null;
  groupId?: string | null;
}

export type LayerDropIntent = 'before' | 'parent' | 'after';

export function layerIndentDepth(
  byId: ReadonlyMap<string, LayerRelationship>,
  layerId: string,
): number {
  const visited = new Set<string>([layerId]);
  let depth = 0;
  const layer = byId.get(layerId);
  // Folder guides already account for group depth. Indent only the part of
  // the parent chain in this folder, even when it is a nested group.
  const folder = layer?.groupId ?? null;
  let parentId = layer?.parentId ?? null;
  while (parentId && !visited.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent || (parent.groupId ?? null) !== folder) break;
    visited.add(parentId);
    depth += 1;
    parentId = parent.parentId;
  }
  return depth;
}

export function layerDropIntent(
  pointerY: number,
  rowTop: number,
  rowHeight: number,
): LayerDropIntent {
  const ratio = rowHeight > 0 ? (pointerY - rowTop) / rowHeight : 0.5;
  if (ratio < 0.25) return 'before';
  if (ratio > 0.75) return 'after';
  return 'parent';
}

/** A group header is one drag source. Loose multi-selections still reorder as a block. */
export function hierarchyDropIntent(
  pointerY: number,
  rowTop: number,
  rowHeight: number,
  targetKind: 'group' | 'layer',
  sourceKind: 'group' | 'layer' | 'selection',
): LayerDropIntent | 'inside' {
  const intent = layerDropIntent(pointerY, rowTop, rowHeight);
  if (intent !== 'parent') return intent;
  if (targetKind === 'group') return 'inside';
  if (sourceKind !== 'selection') return 'parent';
  return pointerY < rowTop + rowHeight / 2 ? 'before' : 'after';
}

/** Pixels per second. Shrink the two activation bands to fit short docked panels. */
export function layerScrollVelocity(pointerY: number, top: number, height: number): number {
  if (height <= 0 || pointerY < top || pointerY > top + height) return 0;
  const band = Math.min(40, height / 4);
  const edge = Math.min(pointerY - top, top + height - pointerY);
  if (edge >= band) return 0;
  return (pointerY < top + height / 2 ? -1 : 1) * (72 + 912 * (1 - edge / band) ** 2);
}

export function canAssignLayerParent(
  layers: readonly LayerRelationship[],
  layerId: string,
  parentId: string,
): boolean {
  if (layerId === parentId) return false;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  if (!byId.has(layerId) || !byId.has(parentId)) return false;
  const visited = new Set<string>();
  let currentId: string | null = parentId;
  while (currentId) {
    if (currentId === layerId || visited.has(currentId)) return false;
    visited.add(currentId);
    currentId = byId.get(currentId)?.parentId ?? null;
  }
  return true;
}
