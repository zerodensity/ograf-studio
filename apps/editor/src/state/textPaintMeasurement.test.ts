import { describe, it, expect } from 'vitest';
import { inkBounds, clippedInkEdges } from './textPaintMeasurement';

describe('text paint diagnostics', () => {
  it('keeps faint antialiasing and identifies a two-pixel right crop in composition coordinates', () => {
    const alpha = new Uint8ClampedArray(6 * 4 * 4);
    alpha[(6 + 1) * 4 + 3] = 1;
    alpha[(12 + 3) * 4 + 3] = 255;
    alpha[(12 + 5) * 4 + 3] = 1;
    const whole = inkBounds(alpha, 6, 200, -3);
    expect(whole).toEqual({ x: 201, y: -2, width: 5, height: 2 });
    alpha[(12 + 5) * 4 + 3] = 0;
    const visible = inkBounds(alpha, 6, 200, -3);
    expect(clippedInkEdges(whole, visible)).toEqual(['right']);
    expect(clippedInkEdges(whole, whole)).toEqual([]);
  });
  it('treats transparent copy as having no ink', () => {
    expect(inkBounds(new Uint8ClampedArray(16), 2, 0, 0)).toBeNull();
    expect(clippedInkEdges(null, null)).toEqual([]);
  });
});
