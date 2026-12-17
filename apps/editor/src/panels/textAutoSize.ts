import {
  anchorsTextBox,
  legacyWidthModifier,
  textSizingOptions,
  autoSizeTextBounds,
  type Layer,
  type LayerTransform,
  type TextElement,
} from '@ograf-editor/scene-model';

export function legacyTextSizingLabel(layer: Layer, element: TextElement) {
  const modifier = legacyWidthModifier(layer);
  if (modifier)
    return modifier.mode === 'shrink' ? 'Shrink proportionally' : 'Squeeze horizontally';
  if (element.autoFit === 'fixed') return 'Fixed box';
  if (element.autoFit === 'squeeze') return 'Squeeze';
  if (element.autoFit !== 'horizontal-fit' && !element.textSizing)
    return textSizingOptions.find((option) => option.value === element.autoFit)?.label;
  return undefined;
}

// Anchored Max Text Width uses the authored box as its stable reference across copy edits.
export function shouldAutoSizeTextBox(layer: Layer, element: TextElement): boolean {
  return element.autoFit === 'auto-size' && !layer.modifiers?.some(anchorsTextBox);
}

export function measureAutoSizedText(element: TextElement): { width: number; height: number } {
  const probe = document.createElement('div');
  Object.assign(probe.style, {
    position: 'fixed',
    left: '-100000px',
    top: '0',
    width: 'max-content',
    height: 'max-content',
    visibility: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'pre',
    lineHeight: String(element.lineHeight),
    letterSpacing: `${element.letterSpacing}px`,
    textTransform: element.textTransform,
    fontFamily: element.fontFamily,
    fontSize: `${Math.max(1, element.fontSize)}px`,
    fontWeight: String(element.fontWeight),
    webkitTextStrokeColor: element.strokeColor,
    webkitTextStrokeWidth: `${Math.max(0, element.strokeWidth)}px`,
    paintOrder: 'stroke fill',
  });
  if (element.textSizing && element.runs.length) {
    for (const run of element.runs) {
      const span = document.createElement('span');
      span.textContent = run.text;
      if (run.fontFamily) span.style.fontFamily = run.fontFamily;
      if (run.fontWeight !== undefined) span.style.fontWeight = String(run.fontWeight);
      if (run.fontStyle) span.style.fontStyle = run.fontStyle;
      probe.appendChild(span);
    }
  } else {
    probe.textContent =
      (element.textTransform === 'uppercase'
        ? element.content.toUpperCase()
        : element.textTransform === 'lowercase'
          ? element.content.toLowerCase()
          : element.content) || ' ';
  }
  document.body.appendChild(probe);
  const bounds = probe.getBoundingClientRect();
  probe.remove();
  const strokeExpansion = Math.max(0, element.strokeWidth);
  return {
    width: Math.max(1, Math.ceil(bounds.width + strokeExpansion)),
    height: Math.max(1, Math.ceil(bounds.height + strokeExpansion)),
  };
}

/** Only write channels that actually change, avoiding unnecessary keys on anchored axes. */
export function measuredTextTransform(
  element: TextElement,
  pose: LayerTransform,
): Partial<LayerTransform> {
  const natural = measureAutoSizedText(element);
  if (!element.textSizing) return natural;
  const bounds = autoSizeTextBounds(element, pose, natural);
  return Object.fromEntries(
    Object.entries(bounds).filter(([key, value]) => pose[key as keyof LayerTransform] !== value),
  );
}
