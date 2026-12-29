import {
  layerGroupMembers,
  layerModifiersErrors,
  type Composition,
  type Layer,
} from '@ograf-editor/scene-model';

/** Ignore links inside the group. Null means unparented, undefined means mixed. */
export function layerGroupParent(
  members: readonly string[],
  layers: ReadonlyMap<string, Layer>,
): string | null | undefined {
  const ids = new Set(members);
  let common: string | null | undefined;
  for (const id of members) {
    const parent = layers.get(id)?.parentId ?? null;
    if (parent && ids.has(parent)) continue;
    if (common !== undefined && common !== parent) return undefined;
    common = parent;
  }
  return common ?? null;
}

/** Only the roots need editing. Leave nested rigs and existing external links intact. */
export function planLayerGroupParent(
  composition: Composition,
  groupId: string,
  parentId: string | null,
): { roots: Layer[] } | { error: string } {
  const members = layerGroupMembers(composition, groupId);
  if (!members.length) return { error: 'Select an existing layer group.' };
  if (members.some((layer) => layer.isLocked))
    return { error: 'Unlock all layers in the group before changing its parent.' };

  const layers = new Map(composition.layers.map((layer) => [layer.id, layer]));
  const ids = members.map((layer) => layer.id);
  if (parentId === null) {
    const common = layerGroupParent(ids, layers);
    if (!common) return { error: 'Only a shared external parent can be cleared as a group.' };
    return { roots: members.filter((layer) => layer.parentId === common) };
  }

  const parent = layers.get(parentId);
  if (!parent) return { error: 'Choose an existing parent layer.' };
  const forbidden = new Set(ids);
  let ancestor: Layer | undefined = parent;
  while (ancestor) {
    if (forbidden.has(ancestor.id))
      return { error: 'A group cannot be parented to itself or a descendant.' };
    forbidden.add(ancestor.id);
    ancestor = ancestor.parentId ? layers.get(ancestor.parentId) : undefined;
  }

  const roots = members.filter((layer) => !layer.parentId);
  if (!roots.length) return { error: 'Every layer in the group already has a parent.' };
  if (
    parent.clipChildren &&
    composition.runtimeCollections.some(
      ({ prototypeLayerIds }) =>
        !prototypeLayerIds.includes(parent.id) &&
        roots.some((layer) => prototypeLayerIds.includes(layer.id)),
    )
  )
    return { error: 'A runtime collection must keep its clip parent inside the prototype.' };
  return { roots };
}

/** Check a proposed drop without publishing a draft or touching the undo history. */
export function canSetLayerGroupParent(
  composition: Composition,
  groupId: string,
  parentId: string | null,
): boolean {
  const plan = planLayerGroupParent(composition, groupId, parentId);
  if ('error' in plan) return false;
  const roots = new Set(plan.roots);
  const layers = composition.layers.map((layer) =>
    roots.has(layer) ? { ...layer, parentId } : layer,
  );
  return !layerModifiersErrors(layers, composition.dataFields).length;
}
