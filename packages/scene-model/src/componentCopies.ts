import { createId } from './id';
import { remapClockTimerLayerActions } from './clockTimer';
import { getResolvedLayerAnimationTracks } from './layerAnimation';
import { remapLayerModifierReferences } from './modifiers';
import { remapVisualRule } from './visualRules';
import type { AnimatableLayerProperty, Composition, FieldDefinition, Layer } from './types';

export function linkedInstanceKey(layer: Layer): string | null {
  const link = layer.componentLink;
  return link ? `${link.componentId}\u0000${link.instanceId}` : null;
}

export function completeLinkedInstanceKeys(
  composition: Composition,
  copiedLayers: Layer[],
): Set<string> {
  const copiedLayerIds = new Set(copiedLayers.map((layer) => layer.id));
  const candidateKeys = new Set(
    copiedLayers.map(linkedInstanceKey).filter((key): key is string => key !== null),
  );
  const complete = new Set<string>();

  for (const key of candidateKeys) {
    const members = composition.layers.filter((layer) => linkedInstanceKey(layer) === key);
    const link = members[0]?.componentLink;
    const definition = link
      ? composition.components.find((candidate) => candidate.id === link.componentId)
      : undefined;
    if (!definition || members.length !== definition.layers.length) continue;
    if (members.some((layer) => !copiedLayerIds.has(layer.id))) continue;
    const sourceLayerIds = members.map((layer) => layer.componentLink?.sourceLayerId);
    if (sourceLayerIds.some((sourceLayerId) => !sourceLayerId)) continue;
    if (new Set(sourceLayerIds).size !== definition.layers.length) continue;
    if (!definition.layers.every((source) => sourceLayerIds.includes(source.id))) continue;
    if (
      members.some((layer) =>
        layer.bindings.some(
          (binding) => !composition.dataFields.some((field) => field.id === binding.fieldId),
        ),
      )
    )
      continue;
    complete.add(key);
  }

  return complete;
}

export function rememberCopiedSchemaIds(
  source: FieldDefinition,
  copy: FieldDefinition,
  ids: Map<string, string>,
): void {
  ids.set(source.id, copy.id);
  source.properties.forEach((child, index) => {
    if (copy.properties[index]) rememberCopiedSchemaIds(child, copy.properties[index]!, ids);
  });
  if (source.items && copy.items) rememberCopiedSchemaIds(source.items, copy.items, ids);
}

/** A duplicated live instance needs a fresh identity map, including its cached inherited values. */
export function remapCopiedComponentLink(
  source: Layer,
  copy: Layer,
  composition: Composition,
  layers: Map<string, string>,
  fields: Map<string, string>,
  offset: { x: number; y: number },
  groups: ReadonlyMap<string, string>,
): void {
  if (!source.componentLink || !copy.componentLink) return;
  const link = structuredClone(source.componentLink);
  link.instanceId = copy.componentLink.instanceId;
  const keys = new Map<string, string>();
  const pairKeys = (before: Array<{ id: string }>, after: Array<{ id: string }>) => {
    before.forEach((key, index) => {
      if (after[index]) keys.set(key.id, after[index]!.id);
    });
  };
  pairKeys(source.keyframes, copy.keyframes);
  for (const [property, entries] of Object.entries(getResolvedLayerAnimationTracks(source)))
    pairKeys(entries ?? [], copy.animationTracks[property as AnimatableLayerProperty] ?? []);
  if (source.loop && copy.loop) {
    keys.set(source.loop.id, copy.loop.id);
    for (const [property, entries] of Object.entries(source.loop.tracks))
      pairKeys(entries ?? [], copy.loop.tracks[property as AnimatableLayerProperty] ?? []);
  }
  pairKeys(source.visualRules, copy.visualRules);
  const keyId = (id: string): string => {
    let result = keys.get(id);
    if (!result) {
      result = createId('component-key');
      keys.set(id, result);
    }
    return result;
  };
  link.fieldIds = Object.fromEntries(
    Object.entries(link.fieldIds ?? {}).map(([id, actual]) => [id, fields.get(actual) ?? actual]),
  );
  link.keyIds = Object.fromEntries(
    Object.entries(link.keyIds ?? {}).map(([id, actual]) => [id, keyId(actual)]),
  );
  if (link.offset) link.offset = { x: link.offset.x + offset.x, y: link.offset.y + offset.y };
  if (link.baseline) {
    const base = link.baseline;
    base.id = copy.id;
    base.groupId = copy.groupId;
    if (base.childTransformReference) {
      base.childTransformReference.x += offset.x;
      base.childTransformReference.y += offset.y;
    }
    if (base.parentId) base.parentId = layers.get(base.parentId) ?? base.parentId;
    if (base.mask)
      base.mask.sourceLayerId = layers.get(base.mask.sourceLayerId) ?? base.mask.sourceLayerId;
    if (base.motionPath)
      base.motionPath.sourceLayerId =
        layers.get(base.motionPath.sourceLayerId) ?? base.motionPath.sourceLayerId;
    if (base.textPath)
      base.textPath.sourceLayerId =
        layers.get(base.textPath.sourceLayerId) ?? base.textPath.sourceLayerId;
    if (base.modifiers)
      base.modifiers = remapLayerModifierReferences(base.modifiers, { layers, groups, fields })!;
    for (const key of base.keyframes) {
      key.id = keyId(key.id);
      key.transform.x += offset.x;
      key.transform.y += offset.y;
    }
    for (const tracks of [base.animationTracks, base.loop?.tracks])
      for (const [property, entries] of Object.entries(tracks ?? {}))
        for (const key of entries ?? []) {
          key.id = keyId(key.id);
          if (property === 'x' || property === 'y') key.value += offset[property];
        }
    if (base.loop) base.loop.id = keyId(base.loop.id);
    base.bindings = base.bindings.map((binding) => ({
      ...binding,
      fieldId: fields.get(binding.fieldId) ?? binding.fieldId,
    }));
    base.visualRules = base.visualRules.map((rule) =>
      remapVisualRule(rule, {
        id: keyId(rule.id),
        layerIds: layers,
        fieldIds: fields,
        groupIds: groups,
      }),
    );
    remapClockTimerLayerActions(base as Layer, layers);
  }
  const remapField = (field: FieldDefinition): void => {
    field.id = fields.get(field.id) ?? field.id;
    field.properties.forEach(remapField);
    if (field.items) remapField(field.items);
    if (field.generatedShaderParameter)
      field.generatedShaderParameter.layerId =
        layers.get(field.generatedShaderParameter.layerId) ??
        field.generatedShaderParameter.layerId;
  };
  for (const base of Object.values(link.fieldBaselines ?? {})) {
    remapField(base);
    const actual = composition.dataFields.find((field) => field.id === base.id);
    if (actual) base.key = actual.key;
  }
  copy.componentLink = link;
}
