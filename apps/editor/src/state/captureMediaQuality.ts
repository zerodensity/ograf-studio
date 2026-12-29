import type { BrowserCaptureResult } from '@ograf-editor/agent-tools/browser-capture-result';
import { readMediaPaintQuality } from '@ograf-editor/ograf-runtime';
import { hasElementMediaPaint, type Composition } from '@ograf-editor/scene-model';

type MediaReport = Pick<BrowserCaptureResult, 'mediaQuality' | 'mediaQualityTruncated'>;
const MAX_MEDIA_LAYERS_PER_FRAME = 64;

/** Inspect the same mounted layers as the picture, before PNG downsampling or replay disposal. */
export function captureMediaQuality(
  composition: Composition,
  root: ParentNode | null,
  target: 'composition' | 'replay' | 'viewport',
  frame?: number,
): MediaReport {
  const expected = new Set(
    composition.layers
      .filter((layer) => hasElementMediaPaint(layer.element))
      .map((layer) => layer.id),
  );
  for (const cue of composition.mediaCues) {
    if (cue.visual.targetLayerId) expected.add(cue.visual.targetLayerId);
  }
  // Compiled collections render clones with their own IDs, not the authoring prototypes.
  if (target !== 'viewport') {
    for (const collection of composition.runtimeCollections) {
      for (const id of collection.prototypeLayerIds) expected.delete(id);
    }
  }
  const selector =
    target === 'composition'
      ? '[data-agent-capture-layer-id]'
      : target === 'replay'
        ? '[data-ograf-layer-id]'
        : '.layer-node[data-layer-id]';
  const mediaQuality: NonNullable<MediaReport['mediaQuality']> = [];
  for (const layer of root?.querySelectorAll<HTMLElement>(selector) ?? []) {
    const layerId =
      layer.dataset.agentCaptureLayerId ?? layer.dataset.ografLayerId ?? layer.dataset.layerId;
    if (!layerId) continue;
    const quality = readMediaPaintQuality(layer);
    if (!quality && !expected.has(layerId)) continue;
    expected.delete(layerId);
    if (mediaQuality.length === MAX_MEDIA_LAYERS_PER_FRAME) {
      return { mediaQuality, mediaQualityTruncated: true };
    }
    mediaQuality.push({ layerId, frame, quality: quality ?? null });
  }
  for (const layerId of expected) {
    if (mediaQuality.length === MAX_MEDIA_LAYERS_PER_FRAME) {
      return { mediaQuality, mediaQualityTruncated: true };
    }
    mediaQuality.push({ layerId, frame, quality: null });
  }
  return mediaQuality.length ? { mediaQuality } : {};
}

/** A rule or animation may change the required pixels between adjacent tiles. */
export function stripMediaQuality(tiles: readonly MediaReport[]): MediaReport {
  const mediaQuality = tiles.flatMap((tile) => tile.mediaQuality ?? []);
  if (!mediaQuality.length) return {};
  return tiles.some((tile) => tile.mediaQualityTruncated)
    ? { mediaQuality, mediaQualityTruncated: true }
    : { mediaQuality };
}
