import type { Layer, LayerGroupRow } from '@ograf-editor/scene-model';
import { layerGroupParent } from '../state/layerGroupParenting';

export type LayerListRow = LayerGroupRow & {
  hasChildren: boolean;
  /** Only label links that aren't already expressed by the tree. Undefined means mixed. */
  externalParentId: string | null | undefined;
};

interface ListNode {
  row: LayerGroupRow;
  parentId: string | null | undefined;
  parent: ListNode | undefined;
  children: ListNode[];
}

/** Build the panel from the full folder list, including folded members.
 * The source rows and composition stay in drawing order for the other views. */
export function layerListRows(
  source: readonly LayerGroupRow[],
  layers: ReadonlyMap<string, Layer>,
  collapsed: ReadonlySet<string>,
): LayerListRow[] {
  const byLayer = new Map<string, ListNode>();
  const folders: ListNode[] = [];
  const nodes = source.map((row) => {
    folders.length = row.depth;
    const node: ListNode = {
      row,
      parentId: row.kind === 'layer' ? row.layer.parentId : layerGroupParent(row.layerIds, layers),
      parent: folders.at(-1),
      children: [],
    };
    if (row.kind === 'layer') byLayer.set(row.layer.id, node);
    else folders.push(node);
    return node;
  });

  // A shared parent can own a whole folder. Keep its subfolders and members
  // inside it, even when they have that same external parent.
  for (const node of nodes) {
    if (!node.parentId) continue;
    const parent = byLayer.get(node.parentId);
    if (!parent) continue;
    const folder = node.parent?.row;
    if (folder?.kind === 'group' && layers.get(node.parentId)?.groupId !== folder.group.id)
      continue;
    // A malformed link must never hide a branch or make traversal cyclic.
    let ancestor: ListNode | undefined = parent;
    while (ancestor && ancestor !== node) ancestor = ancestor.parent;
    if (!ancestor) node.parent = parent;
  }

  const roots: ListNode[] = [];
  for (const node of nodes) (node.parent?.children ?? roots).push(node);
  const rows: LayerListRow[] = [];
  const stack: { node: ListNode; depth: number; parentId: string | null }[] = roots
    .reverse()
    .map((node) => ({ node, depth: 0, parentId: null }));
  while (stack.length) {
    const { node, depth, parentId } = stack.pop()!;
    const { row, children } = node;
    rows.push({
      ...row,
      depth,
      hasChildren: children.length > 0,
      externalParentId: node.parentId === parentId ? null : node.parentId,
    });
    if (row.kind === 'group' ? row.group.collapsed : collapsed.has(row.layer.id)) continue;
    for (let i = children.length - 1; i >= 0; i--) {
      stack.push({
        node: children[i]!,
        depth: depth + 1,
        parentId: row.kind === 'layer' ? row.layer.id : parentId,
      });
    }
  }
  return rows;
}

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
    path.push({
      color: row.kind === 'group' ? row.group.color : 'var(--text-dim)',
      lastChild: index,
    });
    return guides;
  });
}

export interface LayerRelationship {
  id: string;
  parentId: string | null;
  groupId?: string | null;
}

export type LayerDropIntent = 'before' | 'parent' | 'after';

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
