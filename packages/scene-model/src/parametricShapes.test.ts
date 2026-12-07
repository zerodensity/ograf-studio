import { describe, expect, it } from 'vitest';
import {
  createLayerOfKind,
  createPathElement,
  createProject,
  defaultTransformFor,
} from './factory';
import { migrateProject } from './migrations';
import { applyPathEdit, convertLayerToPath, parseEditablePath } from './pathEditing';
import {
  defaultParametricShape,
  MAX_PARAMETRIC_SHAPE_COUNT,
  parametricPathError,
  setParametricShape,
} from './parametricShapes';
import type { ParametricShape, PathElement } from './types';

describe('parametric vector shapes', () => {
  it('creates a circular donut with a closed, transparent compound path', () => {
    const layer = createLayerOfKind('donut');
    const path = layer.element as PathElement;
    expect(layer.name).toBe('Donut');
    expect(defaultTransformFor('donut')).toMatchObject({ width: 200, height: 200 });
    expect(path).toMatchObject({
      type: 'path',
      parametricShape: { kind: 'donut', holeRatio: 0.5 },
      fillRule: 'evenodd',
      overflow: 'visible',
      viewBoxWidth: 100,
      viewBoxHeight: 100,
    });
    expect(parseEditablePath(path.d).map(({ closed }) => closed)).toEqual([true, true]);
    expect(path.d).toContain('M 50 25 A 25 25');
    setParametricShape(path, { kind: 'donut', holeRatio: 0.75 });
    expect(path.d).toContain('M 50 12.5 A 37.5 37.5');
    expect(parametricPathError(path)).toBeNull();
  });

  it('materializes the chosen polygon count and outer/inner star points', () => {
    const polygon = createLayerOfKind('polygon').element as PathElement;
    expect(parseEditablePath(polygon.d)[0]?.nodes).toHaveLength(6);
    setParametricShape(polygon, { kind: 'polygon', sides: MAX_PARAMETRIC_SHAPE_COUNT });
    expect(parseEditablePath(polygon.d)[0]?.nodes).toHaveLength(MAX_PARAMETRIC_SHAPE_COUNT);
    setParametricShape(polygon, { kind: 'polygon', sides: 3 });
    expect(parseEditablePath(polygon.d)[0]?.nodes[0]).toEqual({ x: 50, y: 0 });

    const star = createLayerOfKind('star').element as PathElement;
    const points = parseEditablePath(star.d)[0]!.nodes;
    expect(points).toHaveLength(10);
    for (const [index, point] of points.entries()) {
      expect(Math.hypot(point.x - 50, point.y - 50)).toBeCloseTo(index % 2 ? 25 : 50, 5);
    }
    setParametricShape(star, { kind: 'star', points: 8, innerRatio: 0.25 });
    expect(parseEditablePath(star.d)[0]?.nodes).toHaveLength(16);
  });

  it('changes the geometry while preserving fill and stroke and owning the descriptor', () => {
    const path = createPathElement({ fill: '#e4b700', strokeColor: '#ffffff', strokeWidth: 3 });
    const shape = { kind: 'star', points: 7, innerRatio: 0.4 } as const;
    setParametricShape(path, shape);
    expect(path).toMatchObject({
      parametricShape: shape,
      fill: '#e4b700',
      strokeColor: '#ffffff',
      strokeWidth: 3,
    });
    expect(path.parametricShape).not.toBe(shape);
    expect(parametricPathError(path)).toBeNull();
  });

  it.each<ParametricShape>([
    { kind: 'donut', holeRatio: 1 },
    { kind: 'donut', holeRatio: Infinity },
    { kind: 'star', points: 2, innerRatio: 0.5 },
    { kind: 'star', points: 5, innerRatio: 0 },
    { kind: 'polygon', sides: 5.5 },
    { kind: 'polygon', sides: 65 },
  ])('rejects an invalid descriptor before editing existing geometry %#', (shape) => {
    const path = createLayerOfKind('donut').element as PathElement;
    const before = structuredClone(path);
    expect(() => setParametricShape(path, shape)).toThrow();
    expect(path).toEqual(before);
  });

  it('retains parametric and ordinary paths through document loading', () => {
    const shape = createLayerOfKind('star');
    const ordinary = createLayerOfKind('path');
    const project = createProject();
    project.compositions[0]!.layers.push(shape, ordinary);
    const loaded = migrateProject(JSON.parse(JSON.stringify(project)));
    const [savedShape, savedOrdinary] = loaded.compositions[0]!.layers.slice(-2);
    expect(savedShape?.element).toEqual(shape.element);
    expect(savedOrdinary?.element).toEqual(ordinary.element);
    expect(parametricPathError(savedOrdinary?.element as PathElement)).toBeNull();
  });

  it('detects a stored geometry mismatch', () => {
    const path = createPathElement();
    setParametricShape(path, defaultParametricShape('donut'));
    expect(parametricPathError({ ...path, fillRule: 'nonzero' })).toMatch(/stored path/);
  });

  it('converts to freeform geometry and detaches after successful point edits', () => {
    const layer = createLayerOfKind('star');
    const path = layer.element as PathElement;
    const before = path.d;
    convertLayerToPath(layer);
    expect(layer.element).not.toHaveProperty('parametricShape');
    expect(path.d).toBe(before);

    setParametricShape(path, defaultParametricShape('star'));
    expect(() =>
      applyPathEdit(layer, {
        action: 'move',
        expectedD: 'stale',
        contour: 0,
        node: 0,
        x: 50,
        y: 3,
      }),
    ).toThrow();
    expect(path.parametricShape?.kind).toBe('star');
    applyPathEdit(layer, { action: 'move', expectedD: path.d, contour: 0, node: 0, x: 50, y: 3 });
    expect(layer.element).not.toHaveProperty('parametricShape');
    expect(parseEditablePath(path.d)[0]?.nodes[0]).toEqual({ x: 50, y: 3 });
  });
});
