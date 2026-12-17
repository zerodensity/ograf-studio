import {
  effectEnabled,
  getEffectStack,
  hasElementMediaPaint,
  hasElementShaderPaint,
  type Element,
} from '@ograf-editor/scene-model';
import type { CompiledLayer } from '@ograf-editor/ograf-types';

/** Image alpha/capture consumers require an origin-clean decoded source. */
export function imageNeedsAnonymousRequest(
  layer: CompiledLayer,
  element: Element,
  layers: readonly CompiledLayer[],
): boolean {
  return (
    hasElementShaderPaint(element) ||
    hasElementMediaPaint(element) ||
    getEffectStack(layer.effects).some(
      (effect) => effect.type === 'shader' && effectEnabled(effect, layer.effects),
    ) ||
    layers.some((target) => target.mask?.mode === 'alpha' && target.mask.sourceLayerId === layer.id)
  );
}

/** A decoded image which a content renderer can adopt without starting another request. */
export interface DecodedImage {
  src: string;
  image: HTMLImageElement;
}

/** Loading and decoding must both finish before an image replaces working output. */
export async function waitForDecodedImage(
  image: HTMLImageElement,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) throw new Error('Image preparation was cancelled.');
  let abort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(new Error('Image preparation was cancelled.'));
    signal.addEventListener('abort', abort, { once: true });
  });
  let cleanupLoad = () => {};
  try {
    const loaded = image.complete
      ? Promise.resolve()
      : new Promise<void>((resolve, reject) => {
          const done = () => resolve();
          const failed = () => reject(new Error('An image failed to load.'));
          cleanupLoad = () => {
            image.removeEventListener('load', done);
            image.removeEventListener('error', failed);
          };
          image.addEventListener('load', done, { once: true });
          image.addEventListener('error', failed, { once: true });
        });
    await Promise.race([loaded, cancelled]);
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('An image failed to decode.');
    await Promise.race([image.decode?.() ?? Promise.resolve(), cancelled]);
    if (signal.aborted) throw new Error('Image preparation was cancelled.');
  } finally {
    cleanupLoad();
    signal.removeEventListener('abort', abort);
  }
}

/** Create in the rendering document, including a detached preview's document. */
export function prepareDecodedImage(
  owner: Document,
  src: string,
  signal: AbortSignal,
  crossOrigin?: 'anonymous',
): DecodedImage & { ready: Promise<void> } {
  const image = owner.createElement('img');
  image.decoding = 'async';
  if (crossOrigin) image.crossOrigin = crossOrigin;
  image.src = src;
  const ready = waitForDecodedImage(image, signal);
  // A coordinator can retain a stage before the request that awaits it is admitted.
  void ready.catch(() => undefined);
  return { src, image, ready };
}
