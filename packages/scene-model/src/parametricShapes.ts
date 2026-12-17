import type { ParametricShape, ParametricShapeKind, PathElement } from './types';

export const MIN_PARAMETRIC_SHAPE_COUNT = 3;
export const MAX_PARAMETRIC_SHAPE_COUNT = 64;
export const MIN_PARAMETRIC_SHAPE_RATIO = 0.01;
export const MAX_PARAMETRIC_SHAPE_RATIO = 0.99;
export const PARAMETRIC_PATH_GEOMETRY_KEYS: readonly string[] = [
  'd',
  'fillRule',
  'viewBoxWidth',
  'viewBoxHeight',
  'overflow',
  'stretchInsets',
];

const VIEW_BOX = 100;
const RADIUS = VIEW_BOX / 2;

export function defaultParametricShape(kind: ParametricShapeKind): ParametricShape {
  switch (kind) {
    case 'donut':
      return { kind, holeRatio: 0.5 };
    case 'star':
      return { kind, points: 5, innerRatio: 0.5 };
    case 'polygon':
      return { kind, sides: 6 };
  }
}

function validCount(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_PARAMETRIC_SHAPE_COUNT &&
    value <= MAX_PARAMETRIC_SHAPE_COUNT
  );
}

function validRatio(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    value >= MIN_PARAMETRIC_SHAPE_RATIO &&
    value <= MAX_PARAMETRIC_SHAPE_RATIO
  );
}

export function parametricShapeError(shape: unknown): string | null {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape))
    return 'Enter a parametric shape.';
  const descriptor = shape as Record<string, unknown>;
  const countRange = `${MIN_PARAMETRIC_SHAPE_COUNT} to ${MAX_PARAMETRIC_SHAPE_COUNT}`;
  switch (descriptor.kind) {
    case 'donut':
      return validRatio(descriptor.holeRatio) ? null : 'Donut hole must be between 1% and 99%.';
    case 'star':
      if (!validCount(descriptor.points))
        return `Star points must be a whole number from ${countRange}.`;
      return validRatio(descriptor.innerRatio)
        ? null
        : 'Star inner radius must be between 1% and 99%.';
    case 'polygon':
      return validCount(descriptor.sides)
        ? null
        : `Polygon sides must be a whole number from ${countRange}.`;
    default:
      return 'Choose a donut, star or polygon.';
  }
}

function coordinate(value: number): number {
  return Number(value.toFixed(6));
}

function circle(radius: number, sweep: 0 | 1): string {
  const size = coordinate(radius);
  const top = coordinate(RADIUS - radius);
  const bottom = coordinate(RADIUS + radius);
  const arc = `A ${size} ${size} 0 1 ${sweep}`;
  return `M ${RADIUS} ${top} ${arc} ${RADIUS} ${bottom} ${arc} ${RADIUS} ${top} Z`;
}

function pathGeometry(shape: ParametricShape): Pick<PathElement, 'd' | 'fillRule'> {
  if (shape.kind === 'donut')
    return {
      d: `${circle(RADIUS, 1)} ${circle(RADIUS * shape.holeRatio, 0)}`,
      fillRule: 'evenodd',
    };
  const count = shape.kind === 'star' ? shape.points * 2 : shape.sides;
  const vertices = Array.from({ length: count }, (_, index) => {
    const angle = (2 * Math.PI * index) / count;
    const radius = shape.kind === 'star' && index % 2 ? RADIUS * shape.innerRatio : RADIUS;
    const x = coordinate(RADIUS + radius * Math.sin(angle));
    const y = coordinate(RADIUS - radius * Math.cos(angle));
    return `${x} ${y}`;
  });
  return { d: `M ${vertices.join(' L ')} Z`, fillRule: 'nonzero' };
}

/** Update the authoring controls and the ordinary path used by all renderers together. */
export function setParametricShape(element: PathElement, shape: ParametricShape): void {
  const error = parametricShapeError(shape);
  if (error) throw new Error(error);
  const geometry = pathGeometry(shape);
  Object.assign(element, geometry, {
    parametricShape: { ...shape },
    viewBoxWidth: VIEW_BOX,
    viewBoxHeight: VIEW_BOX,
    overflow: 'visible',
  });
  delete element.stretchInsets;
}

/** The baked geometry is also the fallback for consumers that only understand paths. */
export function parametricPathError(element: PathElement): string | null {
  const shape = element.parametricShape;
  if (shape === undefined) return null;
  const error = parametricShapeError(shape);
  if (error) return error;
  const { d, fillRule } = pathGeometry(shape);
  if (
    element.d !== d ||
    element.fillRule !== fillRule ||
    element.viewBoxWidth !== VIEW_BOX ||
    element.viewBoxHeight !== VIEW_BOX ||
    element.overflow !== 'visible' ||
    element.stretchInsets !== undefined
  )
    return 'Parametric shape controls do not match the stored path geometry.';
  return null;
}
