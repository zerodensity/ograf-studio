import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createFieldDefinition, type TransitionLogicDefinition } from '@ograf-editor/scene-model';
import { PlayoutImageInput } from '../components/PlayoutImageInput';
import { PreviewDataFields } from './PreviewDataFields';
import { PlayoutOperatorControls } from './PlayoutOperatorControls';

vi.mock('../components/PropertyRow', () => ({
  PropertyRow: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}));

const source = 'data:image/png;base64,U2VjcmV0LWJpbmFyeS1wYXlsb2Fk';
const field = createFieldDefinition('image-url', {
  id: 'image',
  key: 'logo',
  label: 'Logo',
  defaultValue: source,
});

describe('operator image field presentation', () => {
  it('offers choose, clear and an editable URL without showing base64 in the control', () => {
    const markup = renderToStaticMarkup(
      createElement(PlayoutImageInput, {
        label: 'Logo',
        value: source,
        scopeKey: 'template-A',
        onChange: () => {},
      }),
    );
    expect(markup).toContain('Choose image…');
    expect(markup).toContain('type="file"');
    expect(markup).toContain('aria-label="Choose Logo image file"');
    expect(markup).toContain('aria-label="Clear Logo image"');
    expect(markup).toContain('Local image');
    expect(markup).not.toContain(source);
    expect(markup).not.toContain('U2VjcmV0');
    expect(markup).not.toContain('Local image budget');
  });

  it('uses the picker in the shared preview form, keeps URL values and disables image controls', () => {
    const markup = renderToStaticMarkup(
      createElement(PreviewDataFields, {
        fields: [field],
        values: { logo: 'https://example.test/logo.png' },
        scopeKey: 'template-A',
        disabled: true,
        maxDataBytes: 64 * 1024,
        onChange: () => {},
      }),
    );
    expect(markup).toContain('value="https://example.test/logo.png"');
    expect(markup).toContain('type="file"');
    expect(markup.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(3);
    expect(markup).toContain('Local image budget: 63 KiB encoded.');
  });

  it('renders a picker in the coordinated operator form without changing its staged Update workflow', () => {
    const definition = {
      id: 'logic',
      slots: [{ id: 'main', name: 'Main', order: 0 }],
      states: [{ id: 'news', name: 'News', slotId: 'main', templateId: 'template-A' }],
    } as TransitionLogicDefinition;
    const markup = renderToStaticMarkup(
      createElement(PlayoutOperatorControls, {
        definition,
        templates: [{ id: 'template-A', name: 'Template A', dataFields: [field] }],
        snapshot: null,
        onCommand: async () => {},
      }),
    );
    expect(markup).toContain('type="file"');
    expect(markup).toContain('Choose image…');
    expect(markup).toContain('Data is staged locally.');
    expect(markup).toContain('Update');
    expect(markup).not.toContain(source);
  });
});
