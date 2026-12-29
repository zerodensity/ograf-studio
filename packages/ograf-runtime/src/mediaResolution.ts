import {
  canonicalLayerRuleProperty,
  hasElementMediaPaint,
  transformMatrix,
  type FrameTransform,
  type Layer,
  type MediaPaintQuality,
} from '@ograf-editor/scene-model';
import type { CompiledLayer } from '@ograf-editor/ograf-types';
import { shaderBackingSizeForLayer } from './shaderRendering';

export type MediaSize = MediaPaintQuality['display'];

// Each paint also needs a coverage surface. Allow UHD, but bound a malformed or
// extreme rule before asking the browser to allocate either canvas.
export const MAX_MEDIA_AXIS = 8192;
export const MAX_MEDIA_PIXELS = 16_777_216;

export function limitMediaSize(size: MediaSize): MediaSize {
  const dimension = (n: number) => (Number.isFinite(n) ? Math.max(1, Math.ceil(n)) : 1);
  const width = dimension(size.width);
  const height = dimension(size.height);
  const ratio = Math.min(
    1,
    MAX_MEDIA_AXIS / width,
    MAX_MEDIA_AXIS / height,
    Math.sqrt(MAX_MEDIA_PIXELS / width / height),
  );
  return {
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio)),
  };
}

/** Reserve known self-directed rule and animation sizes at mount. Other layers'
 * rules, bindings, modifier output and parent transforms are resolved at draw time. */
export function paintBackingSizeForLayer(
  layer: Layer | CompiledLayer,
  element = layer.element,
): MediaSize {
  const size = shaderBackingSizeForLayer(layer);
  if (!hasElementMediaPaint(element)) return size;
  let scale = 1;
  for (const keys of [layer.animationTracks.scale, layer.loop?.tracks.scale]) {
    for (const key of keys ?? [])
      if (Number.isFinite(key.value)) scale = Math.max(scale, key.value);
  }
  let ruleScale = 1;
  for (const rule of layer.visualRules ?? []) {
    if (!rule.enabled) continue;
    for (const action of rule.actions) {
      if (
        action.type !== 'property' ||
        action.targetGroupId ||
        (action.targetLayerId && action.targetLayerId !== layer.id)
      )
        continue;
      const prop = canonicalLayerRuleProperty(action.targetProperty);
      if (prop !== 'layer.width' && prop !== 'layer.height' && prop !== 'layer.scale') continue;
      const value = typeof action.value === 'string' ? Number(action.value) : action.value;
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      if (prop === 'layer.width') size.width = Math.max(size.width, value);
      if (prop === 'layer.height') size.height = Math.max(size.height, value);
      if (prop === 'layer.scale') ruleScale = Math.max(ruleScale, value);
    }
  }
  return limitMediaSize({
    width: size.width * scale * ruleScale,
    height: size.height * scale * ruleScale,
  });
}

/** Rotation doesn't require extra pixels. The lengths of the two transformed
 * basis vectors include inherited scaling exactly once, even with rotated parents. */
export function mediaProjection(pose: FrameTransform, scale: number, outputScale: MediaSize) {
  const [a, b, c, d] = transformMatrix(pose, scale);
  const x = Math.hypot(a * outputScale.width, b * outputScale.height);
  const y = Math.hypot(c * outputScale.width, d * outputScale.height);
  const pixels = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.ceil(n - 1e-6)) : 0);
  return { width: pixels(pose.width * x), height: pixels(pose.height * y) };
}

/** Keep the high-water mark across a rehearsal. Quantize incremental growth
 * so an animated parent doesn't recreate two large surfaces every frame. */
export function growMediaSize(current: MediaSize, required: MediaSize): MediaSize {
  if (required.width <= current.width && required.height <= current.height) return current;
  const grow = (now: number, need: number) =>
    need <= now ? now : need < now + 128 && need < now * 1.5 ? Math.ceil(need / 128) * 128 : need;
  const width = grow(current.width, required.width);
  const height = grow(current.height, required.height);
  // Don't penalize a portrait frame for an earlier, very wide frame.
  if (width * height > MAX_MEDIA_PIXELS || width > MAX_MEDIA_AXIS || height > MAX_MEDIA_AXIS) {
    return limitMediaSize(required);
  }
  return { width, height };
}
