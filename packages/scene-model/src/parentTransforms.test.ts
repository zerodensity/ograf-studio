import { describe, expect, it } from 'vitest';
import { resolveParentTransforms, validChildTransformReference } from './parentTransforms';
import { relativeTransformMatrix } from './masking';

const base = {
  x: 10,
  y: 20,
  width: 100,
  height: 100,
  rotation: 0,
  opacity: 1,
  transformOriginX: 0,
  transformOriginY: 0,
  scale: 1,
};
const layers = [
  { id: 'child', transformParentId: 'mid' },
  { id: 'mask', transformParentId: 'mid' },
  { id: 'mid', transformParentId: 'root', childTransformReference: { ...base, x: 20 } },
  { id: 'root', childTransformReference: base },
];
describe('sampled parent transforms', () => {
  it('carries a resized, turning root through nested artwork and a sibling mask once', () => {
    const poses = new Map([
      ['root', { ...base, width: 50, rotation: 90 }],
      ['mid', { ...base, x: 30 }],
      ['child', { ...base, x: 40 }],
      ['mask', { ...base, x: 50 }],
    ]);
    const evaluate = (pose: (id: string) => typeof base | undefined) =>
      resolveParentTransforms(layers, pose, () => 1);
    const result = evaluate((id) => poses.get(id));
    const child = result.get('child')!;
    const mask = result.get('mask')!;
    expect(child.worldMatrix![4]).toBeCloseTo(10);
    expect(child.worldMatrix![5]).toBeCloseTo(40);
    expect(relativeTransformMatrix(mask, child)[4]).toBeCloseTo(10);
    const second = resolveParentTransforms(
      layers,
      (id) => result.get(id),
      () => 1,
    );
    expect(second).toEqual(result);
    expect(poses.get('child')!.x).toBe(40);
  });
  it('uses the captured pivot and uniform scale, including a collapsed turn', () => {
    const rest = { ...base, transformOriginX: 0.5, rotation: 45, scale: 2 };
    const nodes = [
      { id: 'root', childTransformReference: rest },
      { id: 'child', transformParentId: 'root' },
    ];
    const frame = (scale: number) =>
      resolveParentTransforms(
        nodes,
        (id) => (id === 'root' ? rest : base),
        (id) => (id === 'root' ? scale : 1),
      );
    const child = frame(2).get('child')!;
    expect(child.worldMatrix![4]).toBeCloseTo(base.x);
    expect(child.worldMatrix![5]).toBeCloseTo(base.y);
    expect(frame(0).get('child')!.worldMatrix!.every(Number.isFinite)).toBe(true);
    expect(validChildTransformReference({ ...rest, scale: 0 })).toBe(false);
    expect(validChildTransformReference({ ...rest, width: NaN })).toBe(false);
  });
  it('leaves legacy parent translation untouched', () => {
    expect(
      resolveParentTransforms(
        [{ id: 'p' }, { id: 'c', transformParentId: 'p' }],
        () => base,
        () => 1,
      ).size,
    ).toBe(0);
  });
});
