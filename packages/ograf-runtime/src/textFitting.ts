import type { TextElement } from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor, CompiledLayer } from '@ograf-editor/ograf-types';
import { measureTextAnimationLayout, refreshTextAnimationGradient } from './textAnimationRendering';

interface Size {
  width: number;
  height: number;
}

/** Use fractional layout pixels. Client rectangles include the editor's zoom and layer transforms,
 * while clientWidth/Height round and can give a false overflow on an exact auto-size fit. */
export function textLayoutSize(node: HTMLElement): Size {
  const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
  return {
    width: style?.width?.endsWith('px') ? parseFloat(style.width) : node.clientWidth || 0,
    height: style?.height?.endsWith('px') ? parseFloat(style.height) : node.clientHeight || 0,
  };
}

/** A saved legacy mode without textSizing keeps its original renderer. */
export function usesTextSizing(element: TextElement): boolean {
  return (
    !element.crawl &&
    (element.autoFit === 'horizontal-fit' ||
      (!!element.textSizing && element.autoFit !== 'fixed' && element.autoFit !== 'squeeze'))
  );
}

/** A parked player has no next frame to remeasure its auto-sized boxes and dependants. */
export function observeAutoSizeFonts(
  owner: Document,
  descriptors: readonly CompiledGraphicDescriptor[],
  reflow: () => void,
): (() => void) | undefined {
  const fonts = owner?.fonts;
  if (!fonts?.addEventListener) return;
  const needsLayout = (layer: CompiledLayer) =>
    layer.element.type === 'text' &&
    layer.element.autoFit === 'auto-size' &&
    !!layer.element.textSizing &&
    !layer.textPath;
  if (
    !descriptors.some(
      (graphic) =>
        graphic.layers.some(needsLayout) ||
        graphic.collections?.some((collection) => collection.prototypeLayers.some(needsLayout)),
    )
  )
    return;

  let active = true;
  const settled = () => {
    // Let the document's measurement cache invalidate before sampling the held pose.
    void fonts.ready.then(() => {
      if (active) reflow();
    });
  };
  fonts.addEventListener('loadingdone', settled);
  return () => {
    active = false;
    fonts.removeEventListener('loadingdone', settled);
  };
}

/**
 * Measure in the text's own coordinates so canvas zoom, transforms, and a previous fit
 * never enter the next calculation. Only wrapped copy needs more than one measurement.
 */
export function fitTextInBox(
  element: TextElement,
  box: Size,
  measure: (wrapWidth?: number) => Size,
) {
  const options = element.textSizing;
  const left = options?.paddingLeft ?? 0;
  const top = options?.paddingTop ?? 0;
  const width = Math.max(0, box.width - left - (options?.paddingRight ?? 0));
  const height = Math.max(0, box.height - top - (options?.paddingBottom ?? 0));
  const limit = Math.min(width, options?.maxWidth ?? Infinity);
  const mode = element.autoFit;
  const heightLimit =
    options?.widthOnly && (mode === 'shrink-to-fit' || mode === 'fit-to-width') ? Infinity : height;
  const wrap = mode === 'shrink-to-fit' && options?.wrap && limit > 0;
  const empty = !element.content && !element.runs.some((run) => run.text);
  const sizeAt = (scale: number) => {
    if (empty) return { width: 0, height: 0 };
    // Keep the original shaped glyphs and line grid. At scale S the available
    // unscaled line width is W / S. Remeasure the entire block after each reflow.
    return measure(wrap ? limit / scale : undefined);
  };
  const exceeds = (size: Size, sx: number, sy: number) =>
    size.width * sx > limit + 0.01 || size.height * sy > heightLimit + 0.01;
  let size = sizeAt(1);
  let scaleX = 1;
  let scaleY = 1;
  if (limit > 0 && size.width > 0 && size.height > 0) {
    if (mode === 'horizontal-fit') {
      scaleX = Math.max(options?.minScaleX ?? 0, Math.min(1, limit / size.width));
    } else if (mode === 'shrink-to-fit' || mode === 'fit-to-width') {
      const floor = Math.min(1, element.minFontSize / element.fontSize);
      if (wrap && exceeds(size, 1, 1)) {
        let lower = floor;
        let upper = 1;
        if (!exceeds(sizeAt(lower), lower, lower)) {
          for (let i = 0; i < 16; i++) {
            const candidate = (upper + lower) / 2;
            if (exceeds(sizeAt(candidate), candidate, candidate)) upper = candidate;
            else lower = candidate;
          }
        }
        scaleX = lower;
        size = sizeAt(lower);
      } else {
        const cap = mode === 'shrink-to-fit' ? 1 : Infinity;
        scaleX = Math.max(floor, Math.min(cap, limit / size.width, heightLimit / size.height));
      }
      scaleY = scaleX;
    }
  }

  const ax = element.textAlign === 'left' ? 0 : element.textAlign === 'right' ? 1 : 0.5;
  const ay = element.verticalAlign === 'top' ? 0 : element.verticalAlign === 'bottom' ? 1 : 0.5;
  return {
    scaleX,
    scaleY,
    x: left + ax * (width - size.width * scaleX),
    y: top + ay * (height - size.height * scaleY) + element.baselineShift,
    overflow: exceeds(size, scaleX, scaleY),
  };
}

export function notifyTextFitStatus(node: HTMLElement): void {
  const EventType = node.ownerDocument.defaultView?.CustomEvent ?? globalThis.CustomEvent;
  if (EventType && typeof node.dispatchEvent === 'function')
    node.dispatchEvent(new EventType('ograf-text-fit-status', { bubbles: true, composed: true }));
}

export function applyTextSizing(
  content: HTMLElement,
  element: TextElement,
  box: Size,
  stroke: number,
): void {
  const { style, dataset } = content;
  const fit = measureTextAnimationLayout(content, () =>
    fitTextInBox(element, box, (wrapWidth) => {
      if (wrapWidth !== undefined) style.maxWidth = `${Math.max(0, wrapWidth - 2 * stroke)}px`;
      const natural = textLayoutSize(content);
      return {
        width: natural.width + 2 * stroke,
        height: natural.height + 2 * stroke,
      };
    }),
  );
  const wasOverflowing = dataset.ografFitOverflow === 'true';
  style.left = `${fit.x + stroke * fit.scaleX}px`;
  style.top = `${fit.y + stroke * fit.scaleY}px`;
  style.transform = `scale(${fit.scaleX}, ${fit.scaleY})`;
  dataset.ografAppliedFontSize = String(element.fontSize * fit.scaleY);
  dataset.ografFitRatio = String(fit.scaleX);
  dataset.ografFitScaleX = String(fit.scaleX);
  dataset.ografFitScaleY = String(fit.scaleY);
  dataset.ografFitOverflow = String(fit.overflow);
  dataset.ografFitDegenerate = String(fit.overflow);
  if (element.autoFit === 'shrink-to-fit') {
    dataset.ografShrinkRatio = String(fit.scaleY);
    dataset.ografShrinkDegenerate = String(fit.overflow);
  }
  refreshTextAnimationGradient(content);
  if (wasOverflowing !== fit.overflow) notifyTextFitStatus(content);
}
