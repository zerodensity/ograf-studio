import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTextLayer, textSizingPatch, type Layer } from '@ograf-editor/scene-model';
import { useProjectStore } from '../state/projectStore';
import {
  getHistorySnapshot,
  resetHistory,
  runDiscreteHistoryStep,
  undo,
} from '../state/historyStore';
import { addModifier, exposeModifierNumber } from '../state/modifiersEditing';
import { TextSizingProperties } from './TextSizingProperties';

vi.stubGlobal('window', { clearTimeout });
const markup = (layer: Layer) =>
  renderToStaticMarkup(createElement(TextSizingProperties, { layer, onChange: vi.fn() }));

describe('Text sizing in Properties', () => {
  beforeEach(() => useProjectStore.getState().newProject());

  it('offers exactly four broadcast modes and an optional maximum width on new text', () => {
    const layer = createTextLayer();
    const html = markup(layer);
    expect([...html.matchAll(/<option [^>]*>([^<]+)<\/option>/g)].map((match) => match[1])).toEqual(
      ['Horizontal Fit', 'Auto Size Box', 'Shrink to Fit', 'Fit to Width'],
    );
    expect(html).toContain('value="horizontal-fit" selected');
    expect(html).toContain('Maximum Text Width');
    expect(html).toContain('Min. scale (%)');
    expect(html).toContain('No limit');
    expect(html).not.toContain('Width only');
    expect(html).not.toContain('Minimum font size');
    expect(html).not.toContain('Legacy');
  });

  it('keeps the cap and padding independent when switching modes', () => {
    const layer = createTextLayer();
    if (layer.element.type !== 'text') throw Error('Expected text');
    layer.element.textSizing = { maxWidth: 280, minScaleX: 0.8, paddingLeft: 30, paddingRight: 30 };
    expect(markup(layer)).toContain('value="80"');
    Object.assign(layer.element, textSizingPatch(layer, 'shrink-to-fit'));
    const shrink = markup(layer);
    expect(shrink).toContain('value="280"');
    expect(shrink).toContain('Minimum font size');
    expect(shrink).toContain('Width only');
    expect(shrink).toContain('Wrap lines');
    expect(shrink).not.toContain('Min. scale (%)');
    Object.assign(layer.element, textSizingPatch(layer, 'fit-to-width'));
    expect(markup(layer)).not.toContain('Wrap lines');
    Object.assign(layer.element, textSizingPatch(layer, 'auto-size'));
    expect(markup(layer)).not.toContain('Width only');
    expect(layer.element.textSizing).toEqual({
      maxWidth: 280,
      minScaleX: 0.8,
      paddingLeft: 30,
      paddingRight: 30,
    });
  });

  it.each(['fixed', 'squeeze', 'auto-size', 'shrink-to-fit', 'fit-to-width'] as const)(
    'keeps legacy %s untouched when inspecting it',
    (mode) => {
      const layer = createTextLayer();
      if (layer.element.type !== 'text') throw Error('Expected text');
      layer.element.autoFit = mode;
      layer.element.overflowPolicy = 'ellipsis';
      const original = structuredClone(layer);
      const html = markup(layer);
      expect(html).toContain('Legacy');
      expect(html).not.toContain('value="fixed"');
      expect(html).not.toContain('value="squeeze"');
      expect(layer).toEqual(original);
    },
  );

  it('moves the old limit into Shrink to Fit on a deliberate, undoable switch without losing bindings', () => {
    const store = useProjectStore.getState();
    const layerId = store.addLayer('text');
    const layer = () =>
      useProjectStore.getState().project.compositions[0]!.layers.find((l) => l.id === layerId)!;
    store.updateLayerElement(layerId, { autoFit: 'fixed', overflowPolicy: 'ellipsis' });
    const modifier = addModifier(layerId, 'max-text-width', {
      maxWidth: 280,
      mode: 'shrink',
      anchor: 'right',
      minFontSize: 14,
    });
    const fieldId = exposeModifierNumber(layerId, modifier, 'maxWidth');
    store.updateLayerElement(layerId, { content: 'OSLO' });
    const before = layer();
    expect(before.modifiers?.[0]?.enabled).toBe(true);
    expect(markup(before)).toContain('Max Text Width uses Shrink proportionally');
    resetHistory();
    runDiscreteHistoryStep(
      () => store.updateLayerElement(layerId, textSizingPatch(before, 'shrink-to-fit')),
      'Change text sizing',
    );
    expect(layer().element).toMatchObject({
      autoFit: 'shrink-to-fit',
      textAlign: 'right',
      overflowPolicy: 'visible',
      minFontSize: 14,
      textSizing: { maxWidth: 280, widthOnly: true, wrap: false },
    });
    expect(layer().modifiers?.[0]).toMatchObject({ id: modifier, enabled: false });
    expect(layer().bindings).toContainEqual({
      fieldId,
      targetProperty: 'modifiers.' + modifier + '.maxWidth',
    });
    expect(getHistorySnapshot().past).toHaveLength(1);
    undo();
    expect(layer()).toEqual(before);
  });
});
