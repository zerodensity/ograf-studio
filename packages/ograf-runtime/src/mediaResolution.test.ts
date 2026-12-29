import { describe, expect, it } from 'vitest';
import {
  createLayerOfKind,
  createLayerKeyframe,
  createLayerPropertyKeyframe,
  createMediaPaint,
  createRectangleElement,
  type LayerVisualRule,
} from '@ograf-editor/scene-model';
import {
  growMediaSize,
  limitMediaSize,
  mediaProjection,
  paintBackingSizeForLayer,
  MAX_MEDIA_PIXELS,
} from './mediaResolution';

function makeLayer() {
  const layer = createLayerOfKind('rectangle');
  layer.element = createRectangleElement({
    fill: createMediaPaint({ source: { kind: 'live', inputType: 'nodos', tag: 'TextureInput1' } }),
  });
  layer.keyframes = [
    createLayerKeyframe(0, {
      width: 256,
      height: 256,
      x: 0,
      y: 0,
      opacity: 1,
      rotation: 0,
      transformOriginX: 0.5,
      transformOriginY: 0.5,
    }),
  ];
  layer.animationTracks = {};
  return layer;
}
function rule(targetProperty: string, value: number | string): LayerVisualRule {
  return {
    id: targetProperty,
    name: 'Large',
    enabled: true,
    fieldId: 'layout',
    sourcePath: [],
    operator: 'equals',
    value: 'large',
    actions: [{ type: 'property', targetProperty, value }],
  };
}
const square = (n: number) => ({ width: n, height: n });

describe('media backing resolution', () => {
  it('reserves a 1024 square for canonical and legacy layout rules on a 256 square layer', () => {
    const layer = makeLayer();
    const other = rule('layer.height', 8192);
    other.actions[0] = {
      type: 'property',
      targetProperty: 'layer.height',
      targetLayerId: 'elsewhere',
      value: 8192,
    };
    layer.visualRules = [
      rule('layer.width', 1024),
      rule('height', '1024'),
      other,
      { ...rule('width', 4000), enabled: false },
    ];
    expect(paintBackingSizeForLayer(layer)).toEqual(square(1024));
    expect(layer.keyframes[0]!.transform).toMatchObject(square(256));
    expect(paintBackingSizeForLayer(layer, createRectangleElement())).toEqual(square(256));
  });
  it('includes animated dimensions and multiplicative rule scale', () => {
    const layer = makeLayer();
    layer.animationTracks.width = [createLayerPropertyKeyframe(4, 320)];
    layer.animationTracks.scale = [createLayerPropertyKeyframe(4, 2)];
    layer.visualRules = [rule('layer.scale', 1.5)];
    expect(paintBackingSizeForLayer(layer)).toEqual({ width: 960, height: 768 });
  });
  it('measures the local axes of rotated artwork, including parent and output scale only once', () => {
    const pose = { ...makeLayer().keyframes[0]!.transform, rotation: 90 };
    expect(mediaProjection(pose, 4, square(1))).toEqual(square(1024));
    expect(
      mediaProjection({ ...pose, worldMatrix: [0, 4, -2, 0, 17, 11] }, 4, { width: 2, height: 1 }),
    ).toEqual(square(1024));
    expect(mediaProjection(pose, 1, square(1))).toEqual(square(256));
  });
  it('keeps high-water allocations but prioritizes the current aspect if both peaks exceed the limit', () => {
    let size = square(256);
    for (const width of [1024, 256, 1024, 256]) {
      size = growMediaSize(size, square(width));
      expect(size).toEqual(square(1024));
    }
    const portrait = { width: 2160, height: 7680 };
    expect(growMediaSize({ width: 7680, height: 2160 }, portrait)).toEqual(portrait);
  });
  it('bounds memory and avoids reallocating on every frame of a growing transform', () => {
    let size = square(256),
      changes = 0;
    for (let n = 257; n <= 1024; n++) {
      const next = growMediaSize(size, square(n));
      if (next !== size) changes++;
      expect(next.width).toBeGreaterThanOrEqual(n);
      size = next;
    }
    expect(changes).toBeLessThanOrEqual(6);
    expect(limitMediaSize({ width: 3840, height: 2160 })).toEqual({ width: 3840, height: 2160 });
    const large = limitMediaSize(square(32000));
    expect(large.width * large.height).toBeLessThanOrEqual(MAX_MEDIA_PIXELS);
    expect(limitMediaSize({ width: 100000, height: 1 })).toEqual({ width: 8192, height: 1 });
  });
});
