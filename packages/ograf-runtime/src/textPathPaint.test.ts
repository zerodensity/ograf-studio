import { describe, expect, it } from 'vitest';
import { lineBoxBaseline, svgLinearGradient } from './textPathRendering';

describe('SVG paint for gradient path glyphs', () => {
  it('maps a CSS linear gradient to the SVG vector the CSS gradient line would have', () => {
    // 90deg runs left to right through the box centre; stops at 0 and 1 cover the full width.
    const flat = svgLinearGradient(40, 20, 90, [
      { color: 'red', offset: 0 },
      { color: 'blue', offset: 1 },
    ]);
    expect(flat.x1).toBeCloseTo(0);
    expect(flat.x2).toBeCloseTo(40);
    expect(flat.y1).toBeCloseTo(10);
    expect(flat.y2).toBeCloseTo(10);
    // Stops outside 0..1 narrow or extend the vector and rescale the offsets into 0..1.
    const outside = svgLinearGradient(40, 20, 90, [
      { color: 'red', offset: 1.5 },
      { color: 'white', offset: 2 },
      { color: 'blue', offset: 2.5 },
    ]);
    expect(outside.x1).toBeCloseTo(60);
    expect(outside.x2).toBeCloseTo(100);
    expect(outside.stops.map((stop) => stop.offset)).toEqual([0, 0.5, 1]);
    // A tilted line is as long as the box projected onto it.
    const tilted = svgLinearGradient(30, 40, 0, [
      { color: 'red', offset: 0 },
      { color: 'blue', offset: 1 },
    ]);
    expect(Math.hypot(tilted.x2 - tilted.x1, tilted.y2 - tilted.y1)).toBeCloseTo(40);
  });
  it('puts the baseline where Chromium paints it inside a line box with leading', () => {
    // Negative leading: 56px line, 53 + 14 content area; half-leading -5.5 floors to -6.
    expect(lineBoxBaseline(53, 14, 56)).toBe(47);
    // Positive leading is split evenly, rounding down.
    expect(lineBoxBaseline(40.4, 10.2, 61)).toBe(40 + 5);
    // A line height equal to the content area leaves the baseline at the ascent.
    expect(lineBoxBaseline(53, 14, 67)).toBe(53);
  });
});
