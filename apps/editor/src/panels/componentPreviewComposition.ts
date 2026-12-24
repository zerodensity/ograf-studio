import {
  getLayerTransformAtFrame,
  normalizeCanvasCrop,
  type ComponentDefinition,
  type Composition,
} from '@ograf-editor/scene-model';

export function previewComposition(
  composition: Composition,
  component: ComponentDefinition,
  frame: number,
): Composition {
  const source = { ...composition, ...component.context };
  const poses = component.layers
    .filter((layer) => layer.isVisible && !layer.isMaskOnly)
    .map((layer) => getLayerTransformAtFrame(layer, frame));
  const left = Math.max(0, Math.min(...poses.map((pose) => pose.x)) - 32);
  const top = Math.max(0, Math.min(...poses.map((pose) => pose.y)) - 32);
  const right = Math.max(1, Math.max(...poses.map((pose) => pose.x + pose.width)) + 32);
  const bottom = Math.max(1, Math.max(...poses.map((pose) => pose.y + pose.height)) + 32);
  const width = poses.length ? Math.max(source.width, Math.ceil(right)) : source.width;
  const height = poses.length ? Math.max(source.height, Math.ceil(bottom)) : source.height;
  return {
    ...source,
    width,
    height,
    layers: component.layers,
    dataFields: component.dataFields,
    assets: [
      ...new Map(
        [...composition.assets, ...(component.resources ?? [])].map((asset) => [asset.id, asset]),
      ).values(),
    ],
    patterns: [
      ...new Map(
        [...composition.patterns, ...(component.patterns ?? [])].map((pattern) => [
          pattern.id,
          pattern,
        ]),
      ).values(),
    ],
    components: [],
    runtimeCollections: [],
    mediaCues: component.context?.mediaCues ?? [],
    backgroundColor: 'transparent',
    backgroundPaint: undefined,
    crop: poses.length
      ? normalizeCanvasCrop(
          { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) },
          width,
          height,
        )
      : undefined,
  };
}
