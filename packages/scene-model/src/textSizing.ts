import type { Layer, LayerTransform, TextElement, TextSizing } from './types';

type Box = Pick<LayerTransform, 'x' | 'y' | 'width' | 'height'>;

/** Resize around the authored alignment point, never around the last measured frame. */
export function autoSizeTextBounds(
  element: TextElement,
  transform: Box,
  natural: Pick<Box, 'width' | 'height'>,
): Box {
  const sizing = element.textSizing;
  if (!sizing)
    return { x: transform.x, y: transform.y, width: natural.width, height: natural.height };
  const width = Math.max(
    1,
    Math.min(natural.width, sizing.maxWidth ?? Infinity) +
      (sizing.paddingLeft ?? 0) +
      (sizing.paddingRight ?? 0),
  );
  const height = Math.max(
    1,
    natural.height + (sizing.paddingTop ?? 0) + (sizing.paddingBottom ?? 0),
  );
  const ax = element.textAlign === 'left' ? 0 : element.textAlign === 'right' ? 1 : 0.5;
  const ay = element.verticalAlign === 'top' ? 0 : element.verticalAlign === 'bottom' ? 1 : 0.5;
  return {
    x: transform.x + (transform.width - width) * ax,
    y: transform.y + (transform.height - height) * ay,
    width,
    height,
  };
}

export const textSizingOptions = [
  { value: 'horizontal-fit', label: 'Horizontal Fit' },
  { value: 'auto-size', label: 'Auto Size Box' },
  { value: 'shrink-to-fit', label: 'Shrink to Fit' },
  { value: 'fit-to-width', label: 'Fit to Width' },
] as const;

export type TextSizingMode = (typeof textSizingOptions)[number]['value'];

export function legacyWidthModifier(layer: Layer) {
  const match = layer.modifiers?.find(
    (modifier) => modifier.enabled && modifier.type === 'max-text-width',
  );
  return match?.type === 'max-text-width' ? match.params : undefined;
}

/** Map saved settings only when the designer chooses a new sizing mode. */
export function textSizingPatch(layer: Layer, mode: TextSizingMode): Partial<TextElement> {
  if (layer.element.type !== 'text') throw new Error('Select a text layer to change sizing.');
  const element = layer.element;
  const textSizing = { ...element.textSizing };
  const patch: Partial<TextElement> = { autoFit: mode, textSizing };
  if (element.overflowPolicy !== 'visible') patch.overflowPolicy = 'visible';
  const modifier = legacyWidthModifier(layer);
  if (modifier) {
    const { maxWidth, mode: fit, minFontSize, anchor } = modifier;
    textSizing.maxWidth = maxWidth;
    // The old modifier positions the fitted glyph surface at its own top-left.
    patch.textAlign = anchor === 'center' || anchor === 'right' ? anchor : 'left';
    patch.verticalAlign = 'top';
    if (mode === 'shrink-to-fit' && fit === 'shrink') {
      textSizing.widthOnly = true;
      textSizing.wrap = false;
      patch.minFontSize = Math.min(element.fontSize, minFontSize);
    }
  }
  return patch;
}

/** Called only on explicit edits. Preserve the old stack and any bound or keyed settings. */
export function disableLegacyTextFit(layer: Layer): void {
  if (layer.element.type !== 'text') return;
  for (const modifier of layer.modifiers ?? []) {
    if (modifier.type === 'max-text-width') modifier.enabled = false;
  }
}

export function textSizingErrors(sizing: TextSizing | undefined): string[] {
  if (sizing === undefined) return [];
  if (!sizing || typeof sizing !== 'object' || Array.isArray(sizing))
    return ['Expected text sizing options.'];
  const errors: string[] = [];
  const options: (keyof TextSizing)[] = [
    'maxWidth',
    'minScaleX',
    'wrap',
    'widthOnly',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
  ];
  for (const name of Object.keys(sizing)) {
    if (!options.includes(name as keyof TextSizing))
      errors.push(`Unknown text sizing option "${name}".`);
  }
  if (sizing.maxWidth !== undefined && (!Number.isFinite(sizing.maxWidth) || sizing.maxWidth <= 0))
    errors.push('Maximum Text Width must be a positive number of pixels.');
  for (const k of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) {
    const px = sizing[k];
    if (px !== undefined && (!Number.isFinite(px) || px < 0))
      errors.push(k + ' must be a nonnegative number of pixels.');
  }
  if (
    sizing.minScaleX !== undefined &&
    (!Number.isFinite(sizing.minScaleX) || sizing.minScaleX < 0 || sizing.minScaleX > 1)
  )
    errors.push('Minimum horizontal scale must be between 0 and 1.');
  for (const k of ['widthOnly', 'wrap'] as const)
    if (sizing[k] !== undefined && typeof sizing[k] !== 'boolean')
      errors.push(k + ' must be true or false.');
  return errors;
}
