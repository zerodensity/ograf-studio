import { describe, expect, it } from 'vitest';
import {
  createAsset,
  createChartElement,
  createChartLayer,
  createComposition,
  createFieldDefinition,
  createTextElement,
  createTextLayer,
  createTickerElement,
  createTickerLayer,
} from '@ograf-editor/scene-model';
import { collectExportFontUsage, fontAssetCovers } from './exportFontUsage';

describe('export font usage', () => {
  it('uses the primary CSS family and effective styled runs, without duplicate or fallback faces', () => {
    const text = createTextLayer();
    text.element = createTextElement({
      fontFamily: '"Work Sans", Arial, sans-serif',
      fontWeight: 500,
      runs: [
        { text: 'Work', fontFamily: 'work sans' },
        { text: 'Sans', fontStyle: 'italic' },
        { text: 'Bold', fontWeight: 700, fontFamily: "'Family, Inc.', serif" },
        { text: '', fontFamily: 'Unused' },
      ],
    });
    const generic = createTextLayer();
    generic.element = createTextElement({ fontFamily: 'system-ui, Inter' });
    const guide = createTextLayer();
    guide.isGuide = true;
    guide.element = createTextElement({ fontFamily: 'Guide' });
    expect(collectExportFontUsage(createComposition({ layers: [text, generic, guide] }))).toEqual([
      { family: 'Work Sans', weight: 500, style: 'normal' },
      { family: 'Work Sans', weight: 500, style: 'italic' },
      { family: 'Family, Inc.', weight: 700, style: 'normal' },
    ]);
  });

  it('collects ticker items and charts including feed defaults', () => {
    const ticker = createTickerLayer();
    ticker.element = createTickerElement({
      items: [{ id: 'item', width: 160, element: createTextElement({ fontFamily: 'Inter' }) }],
    });
    const items = createFieldDefinition('text', {
      defaultValue: JSON.stringify([
        { id: 'item', width: 160, element: createTextElement({ fontFamily: 'Oswald' }) },
      ]),
    });
    ticker.bindings = [{ fieldId: items.id, targetProperty: 'items' }];
    const chart = createChartLayer();
    chart.element = createChartElement({ presentation: { fontFamily: 'Lora, serif' } });
    const composition = createComposition({ layers: [ticker, chart], dataFields: [items] });
    expect(collectExportFontUsage(composition)).toEqual([
      { family: 'Inter', weight: 600, style: 'normal' },
      { family: 'Oswald', weight: 600, style: 'normal' },
      { family: 'Lora', weight: 400, style: 'normal' },
    ]);
  });

  it('pairs bound family and weight choices without combining unrelated rows', () => {
    const data = createFieldDefinition('array', {
      defaultValue: [{ type: 'main' }, { type: 'sub' }],
    });
    const text = createTextLayer();
    text.bindings = [
      {
        fieldId: data.id,
        sourcePath: ['type'],
        targetProperty: 'fontFamily',
        valueMap: { main: 'Montserrat', sub: 'Inter', other: 'Lora' },
      },
      {
        fieldId: data.id,
        sourcePath: ['type'],
        targetProperty: 'fontWeight',
        valueMap: { main: 700, sub: 400, other: 600 },
      },
    ];
    const composition = createComposition({ layers: [text], dataFields: [data] });
    expect(collectExportFontUsage(composition)).toEqual([
      { family: 'Montserrat', weight: 700, style: 'normal' },
      { family: 'Inter', weight: 400, style: 'normal' },
      { family: 'Lora', weight: 600, style: 'normal' },
    ]);
  });
});

describe('embedded face coverage', () => {
  it('requires a matching family, weight and style including descriptor defaults', () => {
    const use = { family: 'Lora', weight: 700, style: 'normal' } as const;
    const font = createAsset({ kind: 'font', fontFamily: 'lora' });
    expect(fontAssetCovers(font, use)).toBe(true);
    expect(fontAssetCovers({ ...font, fontWeight: '400 700' }, use)).toBe(true);
    expect(fontAssetCovers({ ...font, fontWeight: '400' }, use)).toBe(false);
    expect(fontAssetCovers({ ...font, fontWeight: '400 600' }, use)).toBe(false);
    expect(fontAssetCovers({ ...font, fontStyle: 'italic' }, use)).toBe(false);
    expect(fontAssetCovers({ ...font, fontFamily: 'Lora Sans' }, use)).toBe(false);
    expect(fontAssetCovers({ ...font, kind: 'image' }, use)).toBe(false);
  });
});
