import {
  applyElementDataValues,
  valueAtSourcePath,
  walkElementContents,
  type Asset,
  type Composition,
  type Element,
  type FieldDefinition,
  type Layer,
} from '@ograf-editor/scene-model';

export interface ExportFontUse {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
}

const GENERIC_FAMILY =
  /^(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-(?:serif|sans-serif|monospace|rounded)|math|emoji|fangsong|inherit|initial|unset|revert|revert-layer|-apple-system|BlinkMacSystemFont)$/i;

function primaryFamily(stack: string): string {
  // A quoted CSS family may contain a comma. Fallback names do not require additional downloads.
  const quoted = /^\s*(['"])(.*?)\1\s*(?:,|$)/.exec(stack);
  return (quoted?.[2] ?? stack.split(',', 1)[0]!).trim().replace(/\s+/g, ' ');
}

export function fontAssetCovers(asset: Asset, use: ExportFontUse): boolean {
  if (asset.kind !== 'font' || (asset.fontStyle || 'normal') !== use.style) return false;
  const family = asset.fontFamily || asset.name.replace(/\.[^.]+$/, '');
  if (family.trim().toLowerCase() !== use.family.toLowerCase()) return false;
  // Match the descriptors emitted by compileDescriptor, including the legacy variable range.
  const [min, max = min] = (asset.fontWeight || '100 900').trim().split(/\s+/).map(Number);
  return min !== undefined && max !== undefined && min <= use.weight && use.weight <= max;
}

type Overrides = Array<[string, unknown]>;

/** Resolve authored defaults and explicit value maps, never arbitrary values from live feeds. */
function* boundFontVariants(layer: Layer, fields: Map<string, FieldDefinition>): Iterable<Element> {
  const bindings = layer.bindings.filter(({ targetProperty }) =>
    /^(?:items|(?:items\.[^.]+\.)?font(?:Family|Weight))$/.test(targetProperty),
  );
  if (!bindings.length) return;

  const rows: Overrides[] = [[]];
  const choices = new Map<string, Overrides>();
  for (const { fieldId, sourcePath, targetProperty, valueMap } of bindings) {
    const field = fields.get(fieldId);
    if (!field) continue;
    const data = field.defaultValue;
    const values = Array.isArray(data) && targetProperty !== 'items' ? data : [data];
    values.forEach((item, i) => {
      const value = valueAtSourcePath(item, sourcePath);
      if (value == null) return;
      const mapped =
        valueMap && Object.hasOwn(valueMap, String(value)) ? valueMap[String(value)] : value;
      (rows[i] ??= []).push([targetProperty, mapped]);
    });
    // A single selector can change both family and weight. Keep those paired.
    for (const [key, value] of Object.entries(valueMap ?? {})) {
      const input = JSON.stringify([fieldId, sourcePath ?? [], key]);
      const changes = choices.get(input) ?? [];
      changes.push([targetProperty, value]);
      choices.set(input, changes);
    }
  }
  const defaults = applyElementDataValues(layer.element, rows[0]!);
  yield defaults;
  for (const row of rows.slice(1)) if (row) yield applyElementDataValues(layer.element, row);
  for (const choice of choices.values()) yield applyElementDataValues(defaults, choice);
}

export function collectExportFontUsage(composition: Composition): ExportFontUse[] {
  const uses = new Map<string, ExportFontUse>();
  const fields = new Map(composition.dataFields.map((field) => [field.id, field]));
  function add(stack: string, weight: number, style: ExportFontUse['style'] = 'normal') {
    const family = primaryFamily(stack);
    if (!family || GENERIC_FAMILY.test(family)) return;
    const key = JSON.stringify([family.toLowerCase(), weight, style]);
    if (!uses.has(key)) uses.set(key, { family, weight, style });
  }
  function collect(source: Element) {
    for (const element of walkElementContents(source)) {
      if (element.type === 'chart' && element.presentation?.fontFamily) {
        add(element.presentation.fontFamily, element.presentation.fontWeight ?? 400);
      }
      if (element.type !== 'text') continue;
      // A clock or a text update can replace all styled runs with the base face.
      add(element.fontFamily, element.fontWeight);
      for (const run of element.runs) {
        if (run.text)
          add(
            run.fontFamily || element.fontFamily,
            run.fontWeight ?? element.fontWeight,
            run.fontStyle,
          );
      }
    }
  }
  // Component instances and collection prototypes already exist as concrete layers.
  for (const layer of composition.layers) {
    if (layer.isGuide) continue;
    collect(layer.element);
    for (const variant of boundFontVariants(layer, fields)) collect(variant);
  }
  return [...uses.values()];
}
