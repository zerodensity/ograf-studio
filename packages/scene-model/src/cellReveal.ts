import type { LayerTransform, PatternCellReveal, TilingPattern } from './types';
import { easedProgress } from './layerAnimation';
import { transformMatrix } from './masking';

export const CELL_SHAPES = ['triangle', 'square', 'diamond', 'circle', 'hexagon'] as const;
export const CELL_EASINGS = ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const;

export function createCellReveal(patch: Partial<PatternCellReveal> = {}): PatternCellReveal {
  return {
    shape: 'triangle',
    cellSize: 66,
    originX: 0,
    originY: 0,
    directionX: 1.02,
    directionY: 1,
    bandWidth: 405,
    coordinates: 'local',
    easing: 'linear',
    invert: false,
    ...patch,
  };
}

const MAX_GRID_POSITIONS = 100_000;

function columnPitch({ shape, cellSize }: PatternCellReveal): number {
  if (shape === 'triangle' || shape === 'hexagon') return cellSize * Math.sqrt(0.75);
  return shape === 'diamond' ? cellSize / 2 : cellSize;
}

export function cellRevealErrors(
  cells: PatternCellReveal,
  bounds?: Pick<TilingPattern, 'width' | 'height'>,
): string[] {
  const errors: string[] = [];
  if (!cells || typeof cells !== 'object') return ['Cell reveal settings must be an object.'];
  if (!CELL_SHAPES.includes(cells.shape)) errors.push('Unknown reveal cell shape.');
  if (!CELL_EASINGS.includes(cells.easing)) errors.push('Unknown cell easing.');
  if (!['local', 'composition'].includes(cells.coordinates))
    errors.push('Cell coordinates must be local or composition.');
  if (typeof cells.invert !== 'boolean') errors.push('Cell inversion must be boolean.');
  for (const [key, min, max] of [
    ['cellSize', 16, 4096],
    ['originX', -65536, 65536],
    ['originY', -65536, 65536],
    ['directionX', -16, 16],
    ['directionY', -16, 16],
    ['bandWidth', 1, 65536],
  ] as const) {
    if (!Number.isFinite(cells[key]) || cells[key] < min || cells[key] > max)
      errors.push(`Cell reveal ${key} must be between ${min} and ${max}.`);
  }
  if (!errors.length && bounds) {
    const columns = 1 + Math.floor((bounds.width + 2 * cells.cellSize) / columnPitch(cells));
    const rows = 3 + Math.ceil(bounds.height / cells.cellSize);
    if (columns * rows > MAX_GRID_POSITIONS)
      errors.push('The reveal grid is too dense for this area. Increase the cell size.');
  }
  return errors;
}

function rounded(value: number): number {
  return Math.round(value * 100000) / 100000;
}

/** Sample a layer's own wave over the shared grid. The projection is in authored pixels. */
export function cellRevealGeometry(
  pattern: TilingPattern,
  threshold: number,
  pose?: LayerTransform,
): { d: string; matrix?: string } {
  const cell = pattern.cellReveal;
  if (!cell) return { d: '' };
  const { width, height } = pattern;
  const { shape, cellSize: side, directionX, directionY, originX, originY, bandWidth } = cell;
  let left = 0,
    top = 0,
    right = width,
    bottom = height;
  let matrix: string | undefined;
  if (pose && cell.coordinates === 'composition') {
    if (!(pose.width > 0 && pose.height > 0)) return { d: '' };
    // Generate the same world grid for every instance, including rotated, resized and cropped edges.
    const [a, b, c, d, x, y] = transformMatrix(pose);
    const determinant = a * d - b * c;
    if (!determinant) return { d: '' };
    const sx = width / pose.width / determinant,
      sy = height / pose.height / determinant;
    matrix = `matrix(${d * sx} ${-b * sy} ${-c * sx} ${a * sy} ${(c * y - d * x) * sx} ${(b * x - a * y) * sy})`;
    left = x + Math.min(0, a * pose.width) + Math.min(0, c * pose.height);
    top = y + Math.min(0, b * pose.width) + Math.min(0, d * pose.height);
    right = x + Math.max(0, a * pose.width) + Math.max(0, c * pose.height);
    bottom = y + Math.max(0, b * pose.width) + Math.max(0, d * pose.height);
  }

  const dx = columnPitch(cell);
  const staggered = shape === 'triangle' || shape === 'hexagon' || shape === 'diamond';
  const margin = side * (Math.abs(directionX) + Math.abs(directionY)) + bandWidth / 2;
  const smallest =
    Math.min(directionX * left, directionX * right) +
    Math.min(directionY * top, directionY * bottom);
  const largest =
    Math.max(directionX * left, directionX * right) +
    Math.max(directionY * top, directionY * bottom);
  if (threshold >= largest + margin) return { d: '' };
  if (threshold <= smallest - margin) return { d: `M0 0H${width}V${height}H0Z` };

  const start = Math.ceil((left - side - originX) / dx);
  const end = Math.floor((right + side - originX) / dx);
  const count = (end - start + 1) * (Math.ceil((bottom - top) / side) + 3);
  // Validation bounds authored grids. Extreme animated world transforms must not stall playback.
  if (
    !Number.isFinite(count) ||
    count > MAX_GRID_POSITIONS ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end)
  )
    return { d: '' };
  const paths: string[] = [];
  const growth = (x: number, y: number) => {
    const fraction = 0.5 + (x * directionX + y * directionY - threshold) / bandWidth;
    return fraction <= 0 ? 0 : fraction >= 1 ? 1 : easedProgress(fraction, cell.easing);
  };
  for (let col = start; col <= end; col++) {
    const x = originX + col * dx;
    const offset = originY + (staggered && col & 1 ? side / 2 : 0);
    const first = Math.ceil((top - side - offset) / side);
    const last = Math.floor((bottom + side - offset) / side);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return { d: '' };
    for (let row = first; row <= last; row++) {
      const y = offset + row * side;
      if (shape === 'triangle') {
        for (const direction of [-1, 1]) {
          const center = x + (direction * dx) / 3;
          const scale = growth(center, y);
          if (!scale) continue;
          const base = rounded(center + (x - center) * scale);
          const tip = rounded(center + (x + direction * (dx + 1) - center) * scale);
          // Opposite orientations traverse the base in opposite directions to keep nonzero winding.
          const half = direction * (side / 2 + 0.8) * scale;
          paths.push(`M${base} ${rounded(y - half)}V${rounded(y + half)}L${tip} ${rounded(y)}Z`);
        }
        continue;
      }
      const scale = growth(x, y);
      if (!scale) continue;
      const radius = (side / 2 + 0.5) * scale;
      const x0 = rounded(x - radius),
        x1 = rounded(x + radius);
      const y0 = rounded(y - radius),
        y1 = rounded(y + radius);
      if (shape === 'square') paths.push(`M${x0} ${y0}H${x1}V${y1}H${x0}Z`);
      else if (shape === 'diamond')
        paths.push(
          `M${rounded(x)} ${y0}L${x1} ${rounded(y)} ${rounded(x)} ${y1} ${x0} ${rounded(y)}Z`,
        );
      else if (shape === 'circle') {
        const r = rounded(radius * Math.SQRT2);
        paths.push(
          `M${rounded(x - r)} ${rounded(y)}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0Z`,
        );
      } else {
        const w = radius / Math.sqrt(3);
        paths.push(
          `M${rounded(x - w)} ${y0}H${rounded(x + w)}L${rounded(x + 2 * w)} ${rounded(y)} ${rounded(x + w)} ${y1}H${rounded(x - w)}L${rounded(x - 2 * w)} ${rounded(y)}Z`,
        );
      }
    }
  }
  return { d: paths.join(''), ...(matrix ? { matrix } : {}) };
}
