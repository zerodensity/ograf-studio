import {
  exactLayerGroup,
  getLayerGroups,
  layerGroupMembers,
  type Composition,
} from '@ograf-editor/scene-model';

/** Expands one layer to its complete persistent group; ungrouped layers stay singular. */
export function selectionIdsForLayer(composition: Composition, layerId: string): string[] {
  const layer = composition.layers.find((candidate) => candidate.id === layerId);
  if (!layer?.groupId) return layer ? [layer.id] : [];
  let groupId = layer.groupId;
  if (composition.layout.layerGroups?.length) {
    const parents = new Map(getLayerGroups(composition).map((g) => [g.id, g.parentGroupId]));
    const seen = new Set<string>();
    while (parents.get(groupId) && !seen.has(groupId)) {
      seen.add(groupId);
      groupId = parents.get(groupId)!;
    }
    return layerGroupMembers(composition, groupId).map((item) => item.id);
  }
  return composition.layers.filter((item) => item.groupId === groupId).map((item) => item.id);
}

/** Resolve a canvas hit without changing how shader drops target complete groups. */
export function selectionForPointer(
  composition: Composition,
  layerId: string,
  options: { enteredGroupId?: string | null; deep?: boolean } = {},
): string[] {
  const layer = composition.layers.find((candidate) => candidate.id === layerId);
  if (!layer) return [];
  if (options.deep || (layer.groupId && layer.groupId === options.enteredGroupId)) return [layerId];
  return selectionIdsForLayer(composition, layerId);
}

/** True only when the selection is exactly one complete persistent group. */
export function isPersistentGroupSelection(composition: Composition, layerIds: string[]): boolean {
  if (layerIds.length < 2) return false;
  return !!exactLayerGroup(composition, layerIds);
}
