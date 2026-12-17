import { describe, expect, it, vi } from 'vitest';
import { createTextElement, type TextElement } from '@ograf-editor/scene-model';
import type { CompiledGraphicDescriptor } from '@ograf-editor/ograf-types';
import { fitTextInBox, observeAutoSizeFonts, usesTextSizing } from './textFitting';
import { prepareModifierTextElement } from './modifierTextRendering';

const box = { width: 320, height: 84 };
const text = createTextElement({
  autoFit: 'horizontal-fit',
  textSizing: { maxWidth: 280 },
  fontFamily: 'Arial',
  fontSize: 64,
  fontWeight: 700,
  minFontSize: 24,
  verticalAlign: 'middle',
  baselineShift: 2,
});

function fit(width: number, patch: Partial<TextElement> = {}, height = 50) {
  return fitTextInBox({ ...text, ...patch }, box, () => ({ width, height }));
}

describe('broadcast text sizing', () => {
  it('refits parked auto-size layouts after font load and ignores disposed or legacy instances', async () => {
    const fonts = Object.assign(new EventTarget(), { ready: Promise.resolve() });
    const owner = { fonts } as unknown as Document;
    const reflow = vi.fn();
    const graphic = (element: TextElement) =>
      ({ layers: [{ element }] }) as CompiledGraphicDescriptor;
    expect(
      observeAutoSizeFonts(owner, [graphic(createTextElement({ autoFit: 'auto-size' }))], reflow),
    ).toBeUndefined();
    const dispose = observeAutoSizeFonts(
      owner,
      [graphic({ ...text, autoFit: 'auto-size' })],
      reflow,
    );
    fonts.dispatchEvent(new Event('loadingdone'));
    await Promise.resolve();
    expect(reflow).toHaveBeenCalledOnce();
    fonts.dispatchEvent(new Event('loadingdone'));
    dispose!();
    await Promise.resolve();
    fonts.dispatchEvent(new Event('loadingdone'));
    await Promise.resolve();
    expect(reflow).toHaveBeenCalledOnce();
  });

  it('preserves the authored height and baseline as copy changes length', () => {
    const short = fit(200);
    expect(short).toMatchObject({ scaleX: 1, scaleY: 1, overflow: false, y: 19 });
    expect(fit(400)).toMatchObject({ scaleX: 0.7, scaleY: 1, overflow: false, y: short.y });
    expect(fit(200)).toEqual(short);
  });

  it('uses the smaller width, without compressing twice', () => {
    const settings = { maxWidth: 280, paddingLeft: 30, paddingRight: 30 };
    expect(fit(400, { textSizing: settings })).toMatchObject({
      scaleX: 260 / 400,
      scaleY: 1,
      x: 30,
      overflow: false,
    });
    expect(fit(400, { textSizing: { ...settings, minScaleX: 0.8 } })).toMatchObject({
      scaleX: 0.8,
      scaleY: 1,
      overflow: true,
    });
  });

  it.each([
    ['left', 10],
    ['center', 60],
    ['right', 110],
  ] as const)('honors %s alignment inside padding', (textAlign, x) => {
    expect(
      fit(200, {
        textAlign,
        textSizing: { paddingLeft: 10, paddingRight: 10, paddingTop: 7, paddingBottom: 9 },
      }),
    ).toMatchObject({ x, y: 18 });
  });

  it('lets Fit to Width enlarge uniformly and respects fixed height and minimums', () => {
    expect(fit(200, { autoFit: 'fit-to-width' })).toMatchObject({ scaleX: 1.4, scaleY: 1.4 });
    expect(fit(200, { autoFit: 'fit-to-width' }, 80)).toMatchObject({ scaleX: 1.05, scaleY: 1.05 });
    expect(fit(400, { autoFit: 'fit-to-width', minFontSize: 56 })).toMatchObject({
      scaleX: 56 / 64,
      scaleY: 56 / 64,
      overflow: true,
    });
    expect(
      fit(200, { autoFit: 'fit-to-width', textSizing: { maxWidth: 280, widthOnly: true } }, 80),
    ).toMatchObject({ scaleX: 1.4, scaleY: 1.4, overflow: false });
  });

  it('keeps both axes at or below 1 in Shrink to Fit, with optional height constraint', () => {
    expect(fit(200, { autoFit: 'shrink-to-fit' })).toMatchObject({ scaleX: 1, scaleY: 1 });
    expect(fit(400, { autoFit: 'shrink-to-fit' })).toMatchObject({ scaleX: 0.7, scaleY: 0.7 });
    expect(
      fit(400, { autoFit: 'shrink-to-fit', textSizing: { paddingBottom: 20 } }, 100),
    ).toMatchObject({ scaleX: 0.64, scaleY: 0.64 });
    expect(
      fit(400, { autoFit: 'shrink-to-fit', textSizing: { widthOnly: true, maxWidth: 280 } }, 160),
    ).toMatchObject({ scaleX: 0.7, scaleY: 0.7, overflow: false });
  });

  it('reflows a wrapped block for each candidate and settles at the largest fitting size', () => {
    const measure = vi.fn((width = 0) =>
      width < 350 ? { width: 175, height: 120 } : { width: 350, height: 60 },
    );
    const result = fitTextInBox(
      { ...text, autoFit: 'shrink-to-fit', textSizing: { wrap: true, maxWidth: 280 } },
      box,
      measure,
    );
    expect(result.scaleX).toBeCloseTo(0.8, 4);
    expect(result.scaleY).toBe(result.scaleX);
    expect(result.overflow).toBe(false);
    expect(measure).toHaveBeenLastCalledWith(280 / result.scaleX);
  });

  it('reports unresolved auto-size and wrapped overflow without truncating', () => {
    expect(fit(400, { autoFit: 'auto-size' })).toMatchObject({
      scaleX: 1,
      scaleY: 1,
      overflow: true,
    });
    expect(
      fit(400, { autoFit: 'shrink-to-fit', textSizing: { wrap: true }, minFontSize: 60 }),
    ).toMatchObject({ scaleX: 60 / 64, overflow: true });
  });

  it('avoids invalid transforms for empty content and zero dimensions', () => {
    const measure = vi.fn(() => ({ width: 400, height: 50 }));
    expect(fitTextInBox({ ...text, content: '' }, box, measure)).toMatchObject({
      scaleX: 1,
      scaleY: 1,
      overflow: false,
    });
    expect(measure).not.toHaveBeenCalled();
    expect(fit(0, { autoFit: 'fit-to-width' }, 0)).toMatchObject({ scaleX: 1, scaleY: 1 });
    expect(fitTextInBox(text, { width: 0, height: 0 }, measure)).toMatchObject({
      scaleX: 1,
      scaleY: 1,
      overflow: true,
    });
  });

  it('preserves the legacy rendering paths until an explicit sizing edit', () => {
    for (const autoFit of [
      'fixed',
      'squeeze',
      'fit-to-width',
      'shrink-to-fit',
      'auto-size',
    ] as const)
      expect(usesTextSizing(createTextElement({ autoFit }))).toBe(false);
    expect(usesTextSizing(createTextElement({ autoFit: 'horizontal-fit' }))).toBe(true);
    expect(usesTextSizing({ ...text, autoFit: 'shrink-to-fit', textSizing: {} })).toBe(true);
    const modifier = {
      id: 'width',
      type: 'max-text-width',
      enabled: true,
      name: 'Cap',
      params: { mode: 'squeeze', maxWidth: 200, minFontSize: 1 },
    } as const;
    expect(prepareModifierTextElement(text, [modifier])).not.toHaveProperty('textSizing');
    expect(prepareModifierTextElement(text, [], true)).not.toHaveProperty('textSizing');
    expect(prepareModifierTextElement(text, [{ ...modifier, enabled: false }])).toBe(text);
    expect(text.textSizing).toEqual({ maxWidth: 280 });
  });
});
