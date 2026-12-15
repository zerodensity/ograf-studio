import type { Composition, Layer, LayerGroup } from './types';
import { createId } from './id';
import { applyModifierSafeGroupChanges } from './modifierReferences';
import {
  isVisualRuleStateAction,
  pruneVisualRuleReferences,
  rehomeVisualRuleGroupOwners,
} from './visualRules';

export type LayerTreeItem = { layerId: string } | { groupId: string };
export type LayerMove = 'before' | 'after' | 'inside' | 'root' | 'up' | 'down' | 'out';
export type LayerGroupPatch = Partial<Pick<LayerGroup, 'name' | 'color' | 'collapsed'>> & {
  visible?: boolean;
  locked?: boolean;
};
export type LayerGroupRow =
  | { kind: 'layer'; layer: Layer; depth: number }
  | { kind: 'group'; group: LayerGroup; depth: number; layerIds: string[] };
type GroupSource = Pick<Composition, 'layout' | 'layers'>;
const colorPattern = /^#[0-9a-f]{6}$/i;

export function layerGroupErrors(composition: GroupSource): string[] {
  const groups = composition.layout.layerGroups;
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) return ['Layer groups must be an array.'];
  const byId = new Map<string, LayerGroup>();
  for (const g of groups) {
    if (
      !g ||
      typeof g.id !== 'string' ||
      !g.id.trim() ||
      typeof g.name !== 'string' ||
      !g.name.trim() ||
      typeof g.color !== 'string' ||
      !colorPattern.test(g.color) ||
      typeof g.collapsed !== 'boolean' ||
      (g.parentGroupId !== null && typeof g.parentGroupId !== 'string') ||
      [g.hiddenMembers, g.lockedMembers].some(
        (a) => a !== undefined && (!Array.isArray(a) || a.some((id) => typeof id !== 'string')),
      )
    )
      return ['Invalid layer group metadata.'];
    if (byId.has(g.id)) return ['Duplicate layer group ID: ' + g.id];
    byId.set(g.id, g);
  }
  const verified = new Set<string>();
  for (const g of groups) {
    const path = new Set<string>();
    let id: string | null = g.id;
    while (id !== null && !verified.has(id)) {
      if (path.has(id)) return ['Circular layer group hierarchy at ' + g.name + '.'];
      path.add(id);
      const item = byId.get(id);
      if (!item) return ['Missing parent group for ' + g.name + '.'];
      id = item.parentGroupId;
    }
    for (const entry of path) verified.add(entry);
  }
  return [];
}

function newGroup(id: string, name: string, parentGroupId: string | null = null): LayerGroup {
  return { id, name, parentGroupId, color: '#659ac9', collapsed: false };
}

/** Read old flat groups without writing anything into the document. Drop empty ancestors. */
export function getLayerGroups(composition: GroupSource): LayerGroup[] {
  const saved = composition.layout.layerGroups ?? [];
  const byId = new Map(saved.map((g) => [g.id, g]));
  const used = new Set<string>();
  const legacy: LayerGroup[] = [];
  for (const layer of composition.layers) {
    let id = layer.groupId;
    while (id && !used.has(id)) {
      used.add(id);
      const group = byId.get(id);
      if (!group) {
        legacy.push(newGroup(id, 'Group ' + (saved.length + legacy.length + 1)));
        break;
      }
      id = group.parentGroupId;
    }
  }
  return [...saved.filter((g) => used.has(g.id)), ...legacy];
}

/** One index for the three editor views. A group appears at its frontmost member.
 * Grouping never rewrites paint order, even for interleaved groups in an older file. */
function groupIndex(composition: GroupSource) {
  const groups = new Map(getLayerGroups(composition).map((g) => [g.id, g]));
  const members = new Map<string, string[]>();
  const children = new Map<string | null, LayerTreeItem[]>();
  function append(parent: string | null, item: LayerTreeItem) {
    let list = children.get(parent);
    if (!list) children.set(parent, (list = []));
    list.push(item);
  }
  for (let i = composition.layers.length - 1; i >= 0; i--) {
    const layer = composition.layers[i]!;
    append(layer.groupId, { layerId: layer.id });
    let parent = layer.groupId;
    const path = new Set<string>();
    while (parent && !path.has(parent)) {
      path.add(parent);
      const group = groups.get(parent);
      if (!group) break;
      let ids = members.get(parent);
      if (!ids) {
        append(group.parentGroupId, { groupId: parent });
        members.set(parent, (ids = []));
      }
      ids.push(layer.id);
      parent = group.parentGroupId;
    }
  }
  return { groups, members, children, byId: new Map(composition.layers.map((l) => [l.id, l])) };
}
type GroupIndex = ReturnType<typeof groupIndex>;

export function layerGroupRows(
  composition: GroupSource,
  includeCollapsed = false,
): LayerGroupRow[] {
  const { groups, members, children, byId } = groupIndex(composition);
  const rows: LayerGroupRow[] = [];
  const stack = (children.get(null) ?? []).map((item) => ({ item, depth: 0 })).reverse();
  while (stack.length) {
    const { item, depth } = stack.pop()!;
    if ('layerId' in item) {
      rows.push({ kind: 'layer', layer: byId.get(item.layerId)!, depth });
      continue;
    }
    const group = groups.get(item.groupId)!;
    rows.push({ kind: 'group', group, depth, layerIds: members.get(group.id)! });
    if (includeCollapsed || !group.collapsed) {
      const items = children.get(group.id) ?? [];
      for (let i = items.length - 1; i >= 0; i--) stack.push({ item: items[i]!, depth: depth + 1 });
    }
  }
  return rows;
}

export function layerGroupMembers(composition: GroupSource, groupId: string): Layer[] {
  const ids = new Set(groupIndex(composition).members.get(groupId));
  return composition.layers.filter((l) => ids.has(l.id));
}

export function groupIdsForLayers(composition: GroupSource, layerIds: readonly string[]): string[] {
  const ids = new Set(layerIds);
  return [...groupIndex(composition).members]
    .filter(([, members]) => members.every((id) => ids.has(id)))
    .map(([id]) => id);
}

/** The highest fully selected group, including a parent with only nested members. */
export function exactLayerGroup(
  composition: GroupSource,
  layerIds: readonly string[],
): string | null {
  if (!layerIds.length) return null;
  const ids = new Set(layerIds);
  for (const row of layerGroupRows(composition, true)) {
    if (
      row.kind === 'group' &&
      row.layerIds.length === ids.size &&
      row.layerIds.every((id) => ids.has(id))
    )
      return row.group.id;
  }
  return null;
}

function requireGroup(index: GroupIndex, id: string) {
  const group = index.groups.get(id);
  if (!group) throw new Error('Layer group not found: ' + id);
  return group;
}
function containerOf(index: GroupIndex, item: LayerTreeItem): string | null {
  if ('groupId' in item) return requireGroup(index, item.groupId).parentGroupId;
  const layer = index.byId.get(item.layerId);
  if (!layer) throw new Error('Layer not found: ' + item.layerId);
  return layer.groupId;
}
function memberIds(index: GroupIndex, item: LayerTreeItem): string[] {
  if ('layerId' in item) {
    if (!index.byId.has(item.layerId)) throw new Error('Layer not found: ' + item.layerId);
    return [item.layerId];
  }
  requireGroup(index, item.groupId);
  return index.members.get(item.groupId)!;
}
function topItems(index: GroupIndex, items: readonly LayerTreeItem[]) {
  const selected = new Set(items.flatMap((item) => memberIds(index, item)));
  const whole = new Set(items.flatMap((item) => ('groupId' in item ? [item.groupId] : [])));
  if (items.length > 1) {
    for (const [id, ids] of index.members)
      if (ids.every((layerId) => selected.has(layerId))) whole.add(id);
  }
  const roots: LayerTreeItem[] = [];
  for (const id of whole) {
    const parent = requireGroup(index, id).parentGroupId;
    if (!parent || !whole.has(parent)) roots.push({ groupId: id });
  }
  for (const layerId of new Set(
    items.flatMap((item) => ('layerId' in item ? [item.layerId] : [])),
  )) {
    const groupId = index.byId.get(layerId)!.groupId;
    if (!groupId || !whole.has(groupId)) roots.push({ layerId });
  }
  return { roots, selected };
}

function saveGroups(composition: Composition, groups: LayerGroup[]) {
  composition.layout.layerGroups = groups;
  composition.layout.layerGroups = getLayerGroups(composition);
}

export function pruneLayerGroups(composition: Composition) {
  if (composition.layout.layerGroups) composition.layout.layerGroups = getLayerGroups(composition);
}

function checkMembers(
  composition: Composition,
  ordered: Layer[],
  changes: Map<string, string | null>,
) {
  for (const collection of composition.runtimeCollections) {
    const ids = new Set(collection.prototypeLayerIds);
    const indexes = ordered.flatMap((l, i) => (ids.has(l.id) ? [i] : []));
    if (
      indexes.some((n, i) => n !== indexes[0]! + i) ||
      collection.prototypeLayerIds.some((id) => changes.has(id))
    )
      throw new Error(
        'Move the complete runtime collection as a group or remove the collection first.',
      );
  }
}

function changeMembers(composition: Composition, changes: Map<string, string | null>) {
  if (!changes.size) return;
  const leaving = new Set(changes.keys());
  const affected = new Set(
    composition.layers.flatMap((layer) =>
      layer.groupId && leaving.has(layer.id) ? [layer.groupId] : [],
    ),
  );
  const movingMembers = affected.size > 0;
  // Organizational parents may still contain nested groups when the last direct
  // object leaves. Rules resolve direct objects; never silently prune such a target.
  if (movingMembers) {
    for (const layer of composition.layers) {
      if (!leaving.has(layer.id) && !layer.isGuide && layer.groupId) affected.delete(layer.groupId);
    }
    if (affected.size) {
      for (const owner of composition.layers) {
        for (const rule of owner.visualRules ?? []) {
          if (
            (rule.hostGroupId && affected.has(rule.hostGroupId)) ||
            rule.actions.some(
              (action) =>
                isVisualRuleStateAction(action) &&
                action.targetGroupId &&
                affected.has(action.targetGroupId),
            )
          ) {
            throw new Error(
              'Retarget the Rule “' +
                rule.name +
                '” before moving the last direct member of its group.',
            );
          }
        }
      }
    }
  }
  // Only one member stores a group Rule. Prepare a transfer on shallow copies so a
  // rejected modifier reassignment cannot change the actual Rule owner.
  const owners = movingMembers ? composition.layers.map((layer) => ({ ...layer })) : [];
  if (movingMembers) rehomeVisualRuleGroupOwners(owners, leaving);
  applyModifierSafeGroupChanges(composition.layers, changes);
  if (movingMembers) {
    owners.forEach((owner, i) => {
      if (owner.visualRules && owner.visualRules !== composition.layers[i]!.visualRules)
        composition.layers[i]!.visualRules = owner.visualRules;
    });
    pruneVisualRuleReferences(composition);
  }
}

export function createLayerGroup(
  composition: Composition,
  layerIds: readonly string[],
  name?: string,
  groupId?: string,
): string {
  const index = groupIndex(composition);
  const { roots, selected } = topItems(
    index,
    layerIds.map((layerId) => ({ layerId })),
  );
  if (selected.size < 2) throw new Error('Select at least two layers to group.');
  if (name !== undefined && !name.trim()) throw new Error('Enter a group name.');
  if (groupId !== undefined && !groupId.trim()) throw new Error('Enter a nonempty group ID.');
  if (groupId && index.groups.has(groupId))
    throw new Error('Canvas group id already exists: ' + groupId);
  const only = roots[0]!;
  if (roots.length === 1 && 'groupId' in only) {
    const existing = requireGroup(index, only.groupId);
    if (!groupId) {
      if (name !== undefined) updateLayerGroup(composition, existing.id, { name });
      return existing.id;
    }
    // An explicitly requested new ID for an exact selection is a rename of the
    // existing group identity, not an extra level with the same set of members.
    const changes = new Map(
      composition.layers.filter((l) => l.groupId === existing.id).map((l) => [l.id, groupId]),
    );
    applyModifierSafeGroupChanges(composition.layers, changes);
    for (const layer of composition.layers) {
      for (const rule of layer.visualRules ?? []) {
        if (rule.hostGroupId === existing.id) rule.hostGroupId = groupId;
        for (const action of rule.actions)
          if (isVisualRuleStateAction(action) && action.targetGroupId === existing.id)
            action.targetGroupId = groupId;
      }
    }
    saveGroups(
      composition,
      [...index.groups.values()].map((group) => {
        if (group.id === existing.id)
          return { ...group, id: groupId, name: name?.trim() ?? group.name };
        return group.parentGroupId === existing.id ? { ...group, parentGroupId: groupId } : group;
      }),
    );
    return groupId;
  }
  const id = groupId ?? createId('group');
  const parent = containerOf(index, only);
  const commonParent = roots.every((item) => containerOf(index, item) === parent) ? parent : null;
  const changes = new Map<string, string | null>();
  for (const item of roots) if ('layerId' in item) changes.set(item.layerId, id);
  checkMembers(composition, composition.layers, changes);
  changeMembers(composition, changes);
  const groups = [...index.groups.values()].map((g) =>
    roots.some((item) => 'groupId' in item && item.groupId === g.id)
      ? { ...g, parentGroupId: id }
      : g,
  );
  let number = groups.length + 1;
  while (groups.some((g) => g.name === 'Group ' + number)) number++;
  groups.push(newGroup(id, name?.trim() ?? 'Group ' + number, commonParent));
  saveGroups(composition, groups);
  return id;
}

export function dissolveLayerGroup(composition: Composition, groupId: string) {
  const index = groupIndex(composition);
  const group = requireGroup(index, groupId);
  const changes = new Map<string, string | null>();
  for (const layer of composition.layers)
    if (layer.groupId === groupId) changes.set(layer.id, group.parentGroupId);
  checkMembers(composition, composition.layers, changes);
  changeMembers(composition, changes);
  saveGroups(
    composition,
    [...index.groups.values()]
      .filter((g) => g.id !== groupId)
      .map((g) => (g.parentGroupId === groupId ? { ...g, parentGroupId: group.parentGroupId } : g)),
  );
}

function sameItem(a: LayerTreeItem, b: LayerTreeItem) {
  return 'groupId' in a
    ? 'groupId' in b && a.groupId === b.groupId
    : 'layerId' in b && a.layerId === b.layerId;
}

/** Move a block in display order. Only an explicit move changes stacking. */
export function moveLayerItems(
  composition: Composition,
  items: readonly LayerTreeItem[],
  move: LayerMove,
  target?: LayerTreeItem,
) {
  if (!items.length) throw new Error('Select a layer or group to move.');
  const index = groupIndex(composition);
  const { roots, selected } = topItems(index, items);
  if ([...selected].some((id) => index.byId.get(id)?.isLocked))
    throw new Error('Unlock the selected layers before moving them.');
  let destination = target;
  let after = move === 'after' || move === 'inside' || move === 'down' || move === 'out';
  if (move === 'up' || move === 'down' || move === 'out') {
    const parent = containerOf(index, roots[0]!);
    if (roots.some((item) => containerOf(index, item) !== parent))
      throw new Error('Select items in the same group.');
    if (move === 'out') {
      if (!parent) return;
      destination = { groupId: parent };
    } else {
      const siblings = index.children.get(parent) ?? [];
      const positions = siblings.flatMap((item, i) =>
        roots.some((r) => sameItem(r, item)) ? [i] : [],
      );
      destination = siblings[move === 'up' ? positions[0]! - 1 : positions.at(-1)! + 1];
      if (!destination) return;
    }
  }
  if (move === 'root') {
    destination = undefined;
    after = true;
  } else if (!destination) throw new Error('Choose a destination layer or group.');
  if (move === 'inside' && (!destination || !('groupId' in destination)))
    throw new Error('Drop inside a group.');
  const parent = destination
    ? move === 'inside' && 'groupId' in destination
      ? destination.groupId
      : containerOf(index, destination)
    : null;
  if (
    parent &&
    !roots.every((item) => containerOf(index, item) === parent) &&
    index.members.get(parent)?.every((id) => index.byId.get(id)?.isLocked)
  )
    throw new Error('Unlock the destination group before adding layers.');
  const movedGroups = new Set(roots.flatMap((item) => ('groupId' in item ? [item.groupId] : [])));
  const ancestors = new Set<string>();
  for (let ancestor = parent; ancestor; ancestor = requireGroup(index, ancestor).parentGroupId) {
    if (movedGroups.has(ancestor) || ancestors.has(ancestor))
      throw new Error('A group cannot contain itself or one of its ancestors.');
    ancestors.add(ancestor);
  }
  if (destination && roots.some((item) => sameItem(item, destination!))) return;
  const changes = new Map<string, string | null>();
  for (const item of roots) {
    if ('layerId' in item && containerOf(index, item) !== parent) changes.set(item.layerId, parent);
  }
  const display = [...composition.layers].reverse();
  const block = display.filter((l) => selected.has(l.id));
  const remaining = display.filter((l) => !selected.has(l.id));
  let position = remaining.length;
  if (destination) {
    const targetIds = new Set(memberIds(index, destination));
    const first = remaining.findIndex((l) => targetIds.has(l.id));
    if (first === -1) {
      if (move !== 'out') throw new Error('The drop target is part of the selection.');
      position = display.findIndex((l) => selected.has(l.id));
    } else {
      position = first;
      if (after) {
        for (let i = remaining.length - 1; i >= first; i--)
          if (targetIds.has(remaining[i]!.id)) {
            position = i + 1;
            break;
          }
      }
    }
  }
  const ordered = [
    ...remaining.slice(0, position),
    ...block,
    ...remaining.slice(position),
  ].reverse();
  checkMembers(composition, ordered, changes);
  const hiddenDestination = [...ancestors].find((id) => {
    const g = requireGroup(index, id);
    return (
      g.hiddenMembers?.length &&
      index.members.get(id)?.every((member) => !index.byId.get(member)!.isVisible)
    );
  });
  if (
    hiddenDestination &&
    composition.runtimeCollections.some((collection) =>
      collection.prototypeLayerIds.some((id) => selected.has(id)),
    )
  )
    throw new Error('Show the destination group before moving a runtime collection into it.');
  changeMembers(composition, changes);
  composition.layers = ordered;
  // Preserve an explicit group hide when membership changes. Only restore layers
  // hidden by an ancestor they actually left, never a hidden subgroup being moved.
  for (const group of index.groups.values()) {
    if (!group.hiddenMembers || ancestors.has(group.id)) continue;
    const members = index.members.get(group.id)!;
    if (members.every((id) => selected.has(id)) && !changes.size) continue;
    const retained = group.hiddenMembers.filter((id) => !selected.has(id));
    if (retained.length === group.hiddenMembers.length) continue;
    for (const id of group.hiddenMembers) {
      const layer = index.byId.get(id);
      if (layer && selected.has(id)) layer.isVisible = true;
    }
    index.groups.set(group.id, { ...group, hiddenMembers: retained });
  }
  if (hiddenDestination) {
    const group = requireGroup(index, hiddenDestination);
    const hidden = new Set(group.hiddenMembers);
    for (const layer of block)
      if (layer.isVisible) {
        hidden.add(layer.id);
        layer.isVisible = false;
      }
    index.groups.set(group.id, { ...group, hiddenMembers: [...hidden] });
  }
  const groups = [...index.groups.values()].map((g) => {
    if (movedGroups.has(g.id)) return { ...g, parentGroupId: parent };
    if (g.id === parent && move === 'inside') return { ...g, collapsed: false };
    return g;
  });
  saveGroups(composition, groups);
}

export function updateLayerGroup(
  composition: Composition,
  groupId: string,
  patch: LayerGroupPatch,
) {
  const index = groupIndex(composition);
  const group = { ...requireGroup(index, groupId) };
  if (patch.name !== undefined) {
    if (!patch.name.trim()) throw new Error('Enter a group name.');
    group.name = patch.name.trim();
  }
  if (patch.color !== undefined) {
    if (!colorPattern.test(patch.color)) throw new Error('Group color must use #RRGGBB.');
    group.color = patch.color;
  }
  if (patch.collapsed !== undefined) group.collapsed = patch.collapsed;
  const members = index.members.get(groupId)!.map((id) => index.byId.get(id)!);
  if (
    patch.visible === false &&
    composition.runtimeCollections.some((collection) =>
      collection.prototypeLayerIds.every((id) => members.some((layer) => layer.id === id)),
    )
  )
    throw new Error('Keep a visible prototype for the runtime collection.');
  for (const [field, key, desired, override] of [
    ['isVisible', 'hiddenMembers', patch.visible, false],
    ['isLocked', 'lockedMembers', patch.locked, true],
  ] as const) {
    if (desired === undefined) continue;
    if (desired === override) {
      const changed = members.filter((l) => l[field] !== desired);
      if (changed.length)
        group[key] = [...new Set([...(group[key] ?? []), ...changed.map((l) => l.id)])];
      for (const layer of changed) layer[field] = desired;
    } else {
      const restore = group[key] ? new Set(group[key]) : null;
      for (const layer of members) if (!restore || restore.has(layer.id)) layer[field] = desired;
      delete group[key];
    }
  }
  index.groups.set(groupId, group);
  composition.layout.layerGroups = [...index.groups.values()];
}

/** Rebuild only the copied hierarchy; keep its links local to the destination. */
export function copyLayerGroups(
  composition: Composition,
  groupMap: ReadonlyMap<string, string>,
  layerMap?: ReadonlyMap<string, string>,
  source?: readonly LayerGroup[],
) {
  if (!groupMap.size) return;
  const metadata = source ?? getLayerGroups(composition);
  const byId = new Map(metadata.map((g) => [g.id, g]));
  const groups = [...(composition.layout.layerGroups ?? [])];
  const names = new Set(groups.map((g) => g.name));
  for (const [oldId, id] of groupMap) {
    const original = byId.get(oldId);
    if (!original) continue;
    const copy: LayerGroup = {
      ...original,
      id,
      parentGroupId: original.parentGroupId
        ? (groupMap.get(original.parentGroupId) ?? (source ? null : original.parentGroupId))
        : null,
    };
    if (names.has(copy.name)) {
      const base = copy.name.replace(/ copy(?: \d+)?$/, '');
      copy.name = base + ' copy';
      let i = 2;
      while (names.has(copy.name)) copy.name = base + ' copy ' + i++;
    }
    names.add(copy.name);
    for (const key of ['hiddenMembers', 'lockedMembers'] as const) {
      const ids = original[key]?.flatMap((old) => layerMap?.get(old) ?? []);
      if (ids?.length) copy[key] = ids;
      else delete copy[key];
    }
    groups.push(copy);
  }
  saveGroups(composition, groups);
}
