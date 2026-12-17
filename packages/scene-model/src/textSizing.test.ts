import { describe, expect, it } from 'vitest';
import { createTextElement } from './factory';
import { autoSizeTextBounds, textSizingErrors } from './textSizing';

describe('Auto Size Box', () => {
  const start = { x: 50, y: 60, width: 320, height: 84 };
  it.each([
    ['left', 'top', 50, 60],
    ['center', 'middle', 95, 70],
    ['right', 'bottom', 140, 80],
  ] as const)('preserves the %s/%s anchor including padding', (textAlign, verticalAlign, x, y) => {
    const element = createTextElement({
      textAlign,
      verticalAlign,
      textSizing: {
        paddingLeft: 10,
        paddingRight: 20,
        paddingTop: 8,
        paddingBottom: 6,
      },
    });
    const short = autoSizeTextBounds(element, start, { width: 200, height: 50 });
    expect(short).toEqual({ x, y, width: 230, height: 64 });
    const long = autoSizeTextBounds(element, short, { width: 400, height: 50 });
    expect(long.width).toBe(430);
    expect(autoSizeTextBounds(element, long, { width: 200, height: 50 })).toEqual(short);
    element.textSizing!.maxWidth = 280;
    expect(autoSizeTextBounds(element, start, { width: 400, height: 50 }).width).toBe(310);
  });

  it('preserves legacy placement and guards invalid sizing values', () => {
    expect(autoSizeTextBounds(createTextElement(), start, { width: 100, height: 40 })).toEqual({
      ...start,
      width: 100,
      height: 40,
    });
    expect(textSizingErrors(undefined)).toEqual([]);
    expect(
      textSizingErrors({ maxWidth: 280, minScaleX: 0.8, wrap: false, widthOnly: true }),
    ).toEqual([]);
    for (const bad of [
      { maxWidth: 0 },
      { paddingTop: -1 },
      { paddingLeft: Infinity },
      { minScaleX: 1.1 },
      { minScaleX: -1 },
    ])
      expect(textSizingErrors(bad)).not.toEqual([]);
  });
});
