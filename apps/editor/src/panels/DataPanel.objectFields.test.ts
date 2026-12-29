import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createFieldDefinition, createProject } from '@ograf-editor/scene-model';
import { useProjectStore } from '../state/projectStore';
import { DataPanel } from './DataPanel';

vi.stubGlobal('window', { clearTimeout });
vi.mock('../state/agentBridge', () => ({ requestNodosTypes: vi.fn() }));
vi.mock('./DataConnectionsSection', () => ({ DataConnectionsSection: () => null }));

vi.mock('../state/projectStore', async (importOriginal) => {
  const store = await importOriginal<typeof import('../state/projectStore')>();
  return {
    ...store,
    useActiveComposition: () => store.useProjectStore.getState().project.compositions[0]!,
  };
});

function renderFields() {
  return renderToStaticMarkup(createElement(DataPanel));
}

describe('object properties in the Data panel', () => {
  it('offers independent switches on groups and nested object items, keeping array controls', () => {
    const project = createProject();
    project.compositions[0]!.dataFields = [
      createFieldDefinition('object', {
        key: 'group',
        properties: [
          createFieldDefinition('array', {
            key: 'markets',
            defaultValue: [{ symbol: 'BTC' }],
            constraints: { minItems: 1, maxItems: 8 },
            items: createFieldDefinition('object', {
              key: 'item',
              defaultValue: { symbol: 'BTC' },
              additionalProperties: true,
              properties: [createFieldDefinition('text', { key: 'symbol', defaultValue: 'BTC' })],
            }),
          }),
          createFieldDefinition('object', { key: 'meta', additionalProperties: false }),
        ],
      }),
      createFieldDefinition('array', {
        key: 'tags',
        items: createFieldDefinition('text', { key: 'item' }),
      }),
    ];
    useProjectStore.getState().loadProject(project);
    const html = renderFields();
    const controls = html.match(/<input[^>]*aria-label="Allow extra fields in [^"]+"[^>]*>/g);
    expect(controls).toHaveLength(3);
    expect(controls![0]).toContain('in group"');
    expect(controls![0]).not.toContain('checked');
    expect(controls![1]).toContain('in group.markets[]"');
    expect(controls![1]).toContain('checked');
    expect(controls![2]).toContain('in group.meta"');
    expect(controls![2]).not.toContain('checked');
    expect(html).toContain('Min items');
    expect(html).toContain('Max items / capacity');
    expect(html).toContain('+ Property');
  });

  it('preserves the option when editing the label and clears it when changing field type', () => {
    const project = createProject();
    const field = createFieldDefinition('object', { key: 'notes' });
    project.compositions[0]!.dataFields = [field];
    const { loadProject, updateDataField } = useProjectStore.getState();
    loadProject(project);
    const current = () => useProjectStore.getState().project.compositions[0]!.dataFields[0]!;
    updateDataField(field.id, { additionalProperties: true });
    updateDataField(field.id, { label: 'Operator notes' });
    expect(current().additionalProperties).toBe(true);
    updateDataField(field.id, { type: 'text', defaultValue: '' });
    expect(current().additionalProperties).toBeUndefined();
    expect(renderFields()).not.toContain('Allow extra fields');
    updateDataField(field.id, { type: 'object', defaultValue: {} });
    updateDataField(field.id, { additionalProperties: true });
    updateDataField(field.id, { type: 'object', nodosType: 'test.Note' });
    expect(current().additionalProperties).toBeUndefined();
    expect(renderFields()).not.toContain('Allow extra fields');
  });
});
