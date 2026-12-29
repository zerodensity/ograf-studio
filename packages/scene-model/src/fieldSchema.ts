import type { FieldDefinition, FieldValue, Layer } from './types';
import { createId } from './id';

export const MAX_NODOS_TYPE_NAME_LENGTH = 256;
export function isNodosTypeName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_NODOS_TYPE_NAME_LENGTH &&
    /^[A-Za-z_][A-Za-z0-9_.]*$/.test(value)
  );
}

/** Existing documents expose fields unless the author explicitly opts them out. */
export function isFieldExposedToOgraf(field: Pick<FieldDefinition, 'exposeToOgraf'>): boolean {
  return field.exposeToOgraf !== false;
}

/** Public array controls also require an exposed item schema. */
export function fieldExposedToOgraf(field: FieldDefinition): boolean {
  return (
    isFieldExposedToOgraf(field) &&
    !(field.type === 'array' && field.items && !isFieldExposedToOgraf(field.items))
  );
}

export function valueAtSourcePath(value: unknown, sourcePath: readonly string[] = []): unknown {
  let current = value;
  for (const segment of sourcePath) {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function fieldDefinitionAtPath(
  field: FieldDefinition,
  sourcePath: readonly string[],
  options: { fromArrayItem?: boolean } = {},
): FieldDefinition | undefined {
  let current = options.fromArrayItem ? (field.items ?? undefined) : field;
  if (!current) return undefined;
  for (const segment of sourcePath) {
    if (current.type !== 'object') return undefined;
    current = current.properties.find((property) => property.key === segment);
    if (!current) return undefined;
  }
  return current;
}

/** A whole ticker feed carries native items of different shapes, even if it
 * starts empty. Respect declared row schemas and explicit author choices.
 * Direct exports can receive a composition that never went through migration. */
export function fieldsWithTickerFeedSchemas(
  fields: FieldDefinition[],
  layers: readonly Layer[],
): FieldDefinition[] {
  const feeds = new Set<FieldDefinition>();
  for (const layer of layers) {
    if (layer.element.type !== 'ticker') continue;
    for (const binding of layer.bindings) {
      if (binding.targetProperty !== 'items') continue;
      const root = fields.find((field) => field.id === binding.fieldId);
      if (!root) continue;
      const feed = fieldDefinitionAtPath(root, binding.sourcePath ?? []);
      if (
        feed?.type === 'array' &&
        feed.items?.type === 'object' &&
        !feed.items.properties.length &&
        feed.items.additionalProperties === undefined
      )
        feeds.add(feed);
    }
  }
  if (!feeds.size) return fields;
  const visit = (field: FieldDefinition): FieldDefinition => {
    if (feeds.has(field) && field.items)
      return { ...field, items: { ...field.items, additionalProperties: true } };
    if (field.type !== 'object') return field;
    const properties = field.properties.map(visit);
    return properties.some((child, index) => child !== field.properties[index])
      ? { ...field, properties }
      : field;
  };
  return fields.map(visit);
}

export interface FieldLeafPath {
  path: string[];
  label: string;
  type: FieldDefinition['type'];
}

export function listFieldLeafPaths(
  field: FieldDefinition,
  options: { fromArrayItem?: boolean } = {},
): FieldLeafPath[] {
  const root = options.fromArrayItem ? field.items : field;
  if (!root) return [];
  const result: FieldLeafPath[] = [];
  const visit = (node: FieldDefinition, path: string[], labels: string[]) => {
    if (node.type === 'object') {
      for (const property of node.properties) {
        visit(property, [...path, property.key], [...labels, property.label || property.key]);
      }
      return;
    }
    if (node.type === 'array') return;
    result.push({ path, label: labels.join(' / ') || node.label || node.key, type: node.type });
  };
  visit(root, [], []);
  return result;
}

export function cloneFieldValue(value: FieldValue): FieldValue {
  return structuredClone(value);
}

/** Deep field-schema clone with a fresh ID for the root and every nested property/item node. */
export function cloneFieldDefinitionWithFreshIds(
  source: FieldDefinition,
  rootId = createId('field'),
): FieldDefinition {
  const cloneNode = (node: FieldDefinition, id = createId('field')): FieldDefinition => ({
    ...structuredClone(node),
    id,
    properties: node.properties.map((property) => cloneNode(property)),
    items: node.items ? cloneNode(node.items) : null,
  });
  return cloneNode(source, rootId);
}
