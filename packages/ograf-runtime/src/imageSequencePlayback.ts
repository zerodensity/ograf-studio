export interface ImageSequenceFrameOptions {
  imageSequenceSourceFrame?: number | undefined;
  imageSequenceFrameRate?: number | undefined;
}

export const IMAGE_SEQUENCE_FRAME_ATTRIBUTE = 'data-ograf-image-sequence-frame';

/** Exact playback settles the current native frame before callers capture the output. */
export async function waitForImageSequenceFramesReady(root: ParentNode): Promise<void> {
  const frames = root.querySelectorAll<HTMLImageElement>(`img[${IMAGE_SEQUENCE_FRAME_ATTRIBUTE}]`);
  await Promise.all([...frames].map((image) => image.decode()));
}

/**
 * Automatic sequences without a marker follow the Play/Take clock. A marked sequence first waits
 * for the authored playhead to reach its marker, then follows its own clock across Step holds.
 */
export class RealtimeImageSequenceClock {
  #playStartMs: number | null = null;
  #layerStartMs = new Map<string, number>();

  get playing(): boolean {
    return this.#playStartMs !== null;
  }

  hasReachedMarker(layerId: string): boolean {
    return this.#layerStartMs.has(layerId);
  }

  start(elapsedMs: number): void {
    this.#playStartMs = elapsedMs;
    this.#layerStartMs.clear();
  }

  reset(): void {
    this.#playStartMs = null;
    this.#layerStartMs.clear();
  }

  sample(
    layerId: string,
    startFrame: number | undefined,
    authoredFrame: number,
    elapsedMs: number,
    frameRate: number,
    markerReachedAtMs = elapsedMs,
  ): number {
    if (this.#playStartMs === null) return 0;
    if (!startFrame || startFrame < 0 || !Number.isFinite(startFrame))
      return Math.max(0, elapsedMs - this.#playStartMs);
    if (authoredFrame < startFrame) {
      this.#layerStartMs.delete(layerId);
      return 0;
    }
    const startMs =
      this.#layerStartMs.get(layerId) ??
      Math.max(this.#playStartMs, Math.min(elapsedMs, markerReachedAtMs));
    this.#layerStartMs.set(layerId, startMs);
    // The frame sampler subtracts the authored delay for both realtime and deterministic callers.
    return (startFrame * 1000) / frameRate + Math.max(0, elapsedMs - startMs);
  }
}
