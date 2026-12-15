import { isMediaPaint, liveInputError, normalizeMediaPaint } from './mediaPaint';
import { isNodosTextureSlot } from './nodosTextureSlots';
import type { LiveInputSource, MediaPaint, MediaPaintSource } from './types';

/**
 * Apply routing defaults only when authoring a source. Project migration and export must
 * keep untyped bindings intact, including custom Nodos keys saved by earlier editors.
 */
export function authoredLiveInput(
  incoming: LiveInputSource,
  previous?: MediaPaintSource,
  context: 'paint' | 'cue' = 'paint',
): LiveInputSource {
  const saved = previous?.kind === 'live' ? previous : undefined;
  const source = { ...incoming };
  if (source.inputType === undefined) {
    if (saved?.inputType) source.inputType = saved.inputType;
    else if (!saved || saved.tag !== source.tag)
      source.inputType = isNodosTextureSlot(source.tag) ? 'nodos' : 'other';
  }
  const error = liveInputError(source, context);
  if (error) throw new Error(error);
  if (source.inputType === 'other') {
    source.tag = source.tag.trim();
    const label = source.studioLabel ?? (saved?.tag === source.tag ? saved.studioLabel : undefined);
    if (label?.trim()) source.studioLabel = label.trim();
    else delete source.studioLabel;
  } else delete source.studioLabel;
  // Switching the route in place keeps the poster, just like Studio's input picker.
  if (
    saved?.fallback &&
    source.fallback === undefined &&
    (source.tag !== saved.tag || source.inputType !== saved.inputType)
  )
    source.fallback = saved.fallback;
  if (source.fallback === '') delete source.fallback;
  return source;
}

export function authoredMediaPaint(paint: MediaPaint, previous?: unknown): MediaPaint {
  if (paint.source?.kind !== 'live') return normalizeMediaPaint(paint);
  return normalizeMediaPaint({
    ...paint,
    source: authoredLiveInput(paint.source, isMediaPaint(previous) ? previous.source : undefined),
  });
}
