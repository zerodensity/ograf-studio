import type { Layer, LayerTransform } from './types';
import { getLayerPropertyValueAtFrame, getLayerTransformAtFrame } from './layerAnimation';
import { type AffineMatrix, type FrameTransform, transformMatrix } from './masking';

export type ChildTransformReference = LayerTransform & { scale: number };

export function childTransformReference(layer: Layer, frame: number): ChildTransformReference {
  const pose = getLayerTransformAtFrame(layer, frame);
  const scale = getLayerPropertyValueAtFrame(layer, 'scale', frame);
  if (scale <= 0 || pose.width <= 0 || pose.height <= 0)
    throw new Error('Choose a frame with a nonzero parent size and scale.');
  return { ...pose, scale };
}

export function validChildTransformReference(value: ChildTransformReference): boolean {
  return (
    !!value &&
    [
      value.x,
      value.y,
      value.width,
      value.height,
      value.transformOriginX,
      value.transformOriginY,
      value.rotation,
      value.opacity,
      value.scale,
    ].every(Number.isFinite) &&
    value.width > 0 &&
    value.height > 0 &&
    value.scale > 0
  );
}

/** Stop baked translation at the first parent that moves its children during playback. */
export function bakedTranslationChildren(layers: readonly Layer[], owner: Layer): Layer[] {
  const children: Layer[] = [];
  const visit = (parent: Layer) => {
    if (parent.childTransformReference) return;
    for (const child of layers) {
      if (child.parentId !== parent.id || children.includes(child)) continue;
      children.push(child);
      visit(child);
    }
  };
  visit(owner);
  return children;
}

function multiply(
  [a, b, c, d, e, f]: AffineMatrix,
  [u, v, w, x, y, z]: AffineMatrix,
): AffineMatrix {
  return [
    a * u + c * v,
    b * u + d * v,
    a * w + c * x,
    b * w + d * x,
    a * y + c * z + e,
    b * y + d * z + f,
  ];
}

/** Map composition-space child artwork from the authored reference into the current parent. */
function parentDelta(
  current: AffineMatrix,
  pose: LayerTransform,
  reference: ChildTransformReference,
): AffineMatrix {
  const [a, b, c, d, e, f] = transformMatrix(reference, reference.scale);
  const det = reference.scale * reference.scale;
  const inverse: AffineMatrix = [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
  const resize: AffineMatrix = [
    pose.width / reference.width,
    0,
    0,
    pose.height / reference.height,
    0,
    0,
  ];
  return multiply(multiply(current, resize), inverse);
}

interface TransformNode {
  id: string;
  transformParentId?: string | null;
  childTransformReference?: ChildTransformReference;
}

/** Resolve a fresh frame in hierarchy order without reordering paint or mutating source keys. */
export function resolveParentTransforms(
  layers: readonly TransformNode[],
  poseOf: (id: string) => LayerTransform | undefined,
  scaleOf: (id: string) => number,
): Map<string, FrameTransform> {
  const result = new Map<string, FrameTransform>();
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const deltas = new Map<string, AffineMatrix | undefined>();
  const resolve = (id: string): AffineMatrix | undefined => {
    if (deltas.has(id)) return deltas.get(id);
    const layer = byId.get(id);
    const pose = poseOf(id);
    if (!layer || !pose) return undefined;
    deltas.set(id, undefined);
    const inherited = layer.transformParentId ? resolve(layer.transformParentId) : undefined;
    const reference = layer.childTransformReference;
    if (!inherited && !reference) return undefined;
    // A layout pass can revisit the same state after a data update. Start from its local pose.
    const { worldMatrix: _world, parentMatrix: _parent, ...authored } = pose as FrameTransform;
    const local = transformMatrix(authored, Math.max(0, scaleOf(id)));
    const worldMatrix = inherited ? multiply(inherited, local) : local;
    result.set(id, { ...authored, worldMatrix, ...(inherited ? { parentMatrix: inherited } : {}) });
    const delta = reference ? parentDelta(worldMatrix, pose, reference) : inherited;
    deltas.set(id, delta);
    return delta;
  };
  for (const layer of layers) resolve(layer.id);
  return result;
}
