import { describe, expect, it } from 'vitest';
import { createLayerOfKind } from './factory';
import { resizeConstrainedLayer, resizeConstrainedLayers } from './layout';
import { createLayerVisualRule } from './visualRules';
import type { VisualRuleAction } from './types';

const hd = { width: 1920, height: 1080 };
const uhd = { width: 3840, height: 2160 };

describe('responsive rule geometry', () => {
  it('only projects absolute numeric values, preserving zero and fractional sizes', () => {
    const layer = createLayerOfKind('rectangle');
    layer.constraints = { horizontal: 'scale', vertical: 'scale' };
    const unchanged: VisualRuleAction[] = [
      { type: 'property', targetProperty: 'layer.offsetX', value: 16 },
      { type: 'property', targetProperty: 'layer.rotation', value: 45 },
      { type: 'property', targetProperty: 'layer.opacity', value: 0.5 },
      { type: 'property', targetProperty: 'layer.width', value: 0 },
      { type: 'property', targetProperty: 'layer.x', value: { fieldId: 'source' } },
      { type: 'property', targetProperty: 'layer.y', value: 'dynamic' },
      { type: 'set-data', fieldId: 'score', mode: 'set', value: 100 },
      { type: 'visibility', visible: true },
    ];
    layer.visualRules = [
      createLayerVisualRule({
        actions: [
          { type: 'property', targetProperty: 'x', value: -12.25 },
          { type: 'property', targetProperty: 'layer.height', value: '0.75' },
          ...structuredClone(unchanged),
        ],
      }),
    ];
    resizeConstrainedLayer(layer, hd, uhd);
    expect(layer.visualRules[0]!.actions).toEqual([
      { type: 'property', targetProperty: 'x', value: -24.5 },
      { type: 'property', targetProperty: 'layer.height', value: '1.5' },
      ...unchanged,
    ]);
  });

  it('keeps shared group values together and resolves each mixed constraint in place', () => {
    const a = createLayerOfKind('rectangle');
    const b = createLayerOfKind('rectangle');
    a.groupId = b.groupId = 'panels';
    a.constraints = { horizontal: 'scale', vertical: 'bottom' };
    b.constraints = { horizontal: 'center', vertical: 'bottom' };
    a.visualRules = [
      createLayerVisualRule({
        hostGroupId: 'panels',
        actions: [
          { type: 'property', targetProperty: 'layer.y', value: 20 },
          { type: 'property', targetProperty: 'layer.x', value: 40, transitionFrames: 8 },
          { type: 'property', targetProperty: 'layer.width', value: 30, targetLayerId: b.id },
        ],
      }),
    ];
    const external = createLayerOfKind('text');
    external.visualRules = [
      createLayerVisualRule({
        actions: [
          { type: 'property', targetProperty: 'y', targetGroupId: 'panels', value: 20 },
          { type: 'property', targetProperty: 'width', targetGroupId: 'panels', value: 30 },
        ],
      }),
    ];
    resizeConstrainedLayers({ layers: [external, a, b] }, hd, uhd);
    expect(a.visualRules[0]!.actions).toEqual([
      { type: 'property', targetProperty: 'layer.y', value: 1100 },
      {
        type: 'property',
        targetProperty: 'layer.x',
        value: 80,
        transitionFrames: 8,
        targetLayerId: a.id,
      },
      {
        type: 'property',
        targetProperty: 'layer.x',
        value: 1000,
        transitionFrames: 8,
        targetLayerId: b.id,
      },
      { type: 'property', targetProperty: 'layer.width', value: 30, targetLayerId: b.id },
    ]);
    expect(external.visualRules[0]!.actions).toEqual([
      { type: 'property', targetProperty: 'y', targetGroupId: 'panels', value: 1100 },
      { type: 'property', targetProperty: 'width', targetLayerId: a.id, value: 60 },
      { type: 'property', targetProperty: 'width', targetLayerId: b.id, value: 30 },
    ]);
  });
});
