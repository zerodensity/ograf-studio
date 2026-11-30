import { getTrackValueAtFrame } from './layerAnimation';
import type { ImageSequenceElement, LayerPropertyKeyframe } from './types';

/** Source Frame keys are numbered from 1 and use the layer's ordinary easing. */
export function sampleImageSequenceSourceFrame(
  track: readonly LayerPropertyKeyframe[] | undefined,
  frame: number,
): number | undefined {
  return track?.length ? getTrackValueAtFrame(track, frame, 1) : undefined;
}

/** Round to a source frame number within the current sequence's bounds. */
export function clampImageSequenceSourceFrame(
  element: ImageSequenceElement,
  value: number,
): number {
  return Math.max(1, Math.min(element.frames.length, Math.round(value)));
}

/** Index of the displayed source image. A keyed frame overrides automatic playback. */
export function imageSequenceFrameIndex(
  element: ImageSequenceElement,
  elapsedMs: number,
  compositionFrameRate: number,
  sourceFrame?: number,
): number {
  const count = element.frames.length;
  if (count < 2) return 0;
  if (sourceFrame !== undefined) return clampImageSequenceSourceFrame(element, sourceFrame) - 1;

  const startMs = ((element.startFrame ?? 0) * 1000) / compositionFrameRate;
  const elapsed = Math.max(0, elapsedMs - startMs);
  // Timestamp conversion can leave an exact source frame just below its integer boundary.
  const index = Math.floor((elapsed / 1000) * Math.max(1, element.fps) + 1e-9);
  return element.loop ? index % count : Math.min(count - 1, index);
}
