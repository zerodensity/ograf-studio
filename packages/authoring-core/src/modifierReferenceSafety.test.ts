import { describe, expect, it } from 'vitest';
import {
  addLayerModifier,
  createFieldDefinition,
  createLayerOfKind,
  createProject,
  createShaderPaint,
  syncCompositionShaderParameterFields,
} from '@ograf-editor/scene-model';
import { AuthoringSession } from './session';

function fixture() {
  const project = createProject(),
    composition = project.compositions[0]!;
  const title = createLayerOfKind('text'),
    panel = createLayerOfKind('rectangle');
  title.groupId = 'smart';
  panel.groupId = 'smart';
  const field = createFieldDefinition('text', { key: 'headline', defaultValue: 'Name' });
  addLayerModifier(panel, 'auto-size', { source: { kind: 'layer', layerId: title.id } });
  addLayerModifier(panel, 'hide-empty', {
    source: { kind: 'field', fieldId: field.id, sourcePath: [] },
  });
  composition.layers = [title, panel];
  composition.dataFields = [field];
  return { project, title, panel, field, composition };
}
describe('atomic authoring modifier reference lifecycle', () => {
  it('retargets generated shader fields after copied shader declarations create their new identities', () => {
    const f = fixture();
    if (f.panel.element.type !== 'rectangle') throw new Error('Expected rectangle.');
    f.panel.element.fill = createShaderPaint();
    syncCompositionShaderParameterFields(f.composition);
    const generated = f.composition.dataFields.find((field) => field.generatedShaderParameter)!;
    expect(generated).toBeDefined();
    addLayerModifier(f.title, 'hide-empty', {
      source: { kind: 'field', fieldId: generated.id, sourcePath: [] },
    });
    const session = new AuthoringSession(f.project, 'modifier-shader-fields');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'duplicate_group',
          source: { groupId: 'smart' },
          count: 1,
          fieldKeyRewrite: { from: 'headline', to: 'headline_{n}' },
        },
      ],
    });
    const copy = result.summary.duplicateGroups[0]!.copies[0]!,
      title = result.project.compositions[0]!.layers.find(
        (layer) => layer.id === copy.layers[f.title.id],
      )!;
    expect(copy.fields[generated.id]).not.toBe(generated.id);
    expect(title.modifiers?.[0]).toMatchObject({
      params: { source: { fieldId: copy.fields[generated.id] } },
    });
  });
  it('duplicates internal geometry and modifier-only field references independently', () => {
    const f = fixture(),
      session = new AuthoringSession(f.project, 'modifier-copies');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'duplicate_group',
          source: { groupId: 'smart' },
          count: 1,
          fieldKeyRewrite: { from: 'headline', to: 'headline_{n}' },
        },
      ],
    });
    const copy = result.summary.duplicateGroups[0]!.copies[0]!,
      panel = result.project.compositions[0]!.layers.find(
        (layer) => layer.id === copy.layers[f.panel.id],
      )!;
    expect(panel.modifiers?.[0]).toMatchObject({
      params: { source: { layerId: copy.layers[f.title.id] } },
    });
    expect(panel.modifiers?.[1]).toMatchObject({
      params: { source: { fieldId: copy.fields[f.field.id] } },
    });
    expect(copy.fields[f.field.id]).not.toBe(f.field.id);
  });
  it('blocks referenced layer/field deletion atomically, while force field removal clears only the owned Hide modifier', () => {
    const f = fixture(),
      session = new AuthoringSession(f.project, 'modifier-delete');
    expect(() =>
      session.apply({
        expectedRevision: 0,
        operations: [{ type: 'remove_layer', layerId: f.title.id }],
      }),
    ).toThrow(/Retarget/);
    expect(() =>
      session.apply({
        expectedRevision: 0,
        operations: [{ type: 'remove_data_field', fieldId: f.field.id }],
      }),
    ).toThrow(/Cannot remove/);
    expect(session.snapshot().revision).toBe(0);
    const removed = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'remove_data_field', fieldId: f.field.id, force: true }],
    });
    expect(removed.project.compositions[0]!.dataFields).toHaveLength(0);
    expect(
      removed.project.compositions[0]!.layers.find(
        (layer) => layer.id === f.panel.id,
      )?.modifiers?.map((modifier) => modifier.type),
    ).toEqual(['auto-size']);
  });
  it('duplicates nested groups without widening modifier or Rule targets to the outer group', () => {
    const f = fixture();
    const logo = createLayerOfKind('rectangle');
    const mask = createLayerOfKind('ellipse');
    logo.mask = { mode: 'alpha', sourceLayerId: mask.id, inverted: false };
    mask.isMaskOnly = true;
    logo.groupId = mask.groupId = 'badge';
    f.composition.layers.push(logo, mask);
    addLayerModifier(f.title, 'hide-empty', {
      source: { kind: 'layer', layerId: f.title.id, property: 'content' },
      target: { kind: 'group', groupId: 'smart' },
    });
    const session = new AuthoringSession(f.project, 'nested-copies');
    const grouping = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'group_layers',
          layerIds: f.composition.layers.map((layer) => layer.id),
          name: 'Team',
          id: 'team',
        },
        {
          type: 'update_layer_group',
          groupId: 'badge',
          patch: { name: 'Badge', color: '#342143', collapsed: true },
        },
        {
          type: 'set_layer_visual_rules',
          layerId: f.title.id,
          rules: [
            {
              id: 'swap',
              name: 'Swap badge',
              enabled: true,
              trigger: 'click',
              hostGroupId: 'smart',
              fieldId: '',
              sourcePath: [],
              operator: 'equals',
              actions: [{ type: 'toggle-visibility', targetGroupId: 'badge' }],
            },
          ],
        },
      ],
    });
    expect(grouping.validation.valid).toBe(true);
    const result = session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'duplicate_group', source: { groupId: 'team' }, count: 2, bindings: 'share' },
      ],
    });
    const composition = result.project.compositions[0]!;
    const copies = result.summary.duplicateGroups[0]!.copies;
    expect(new Set(copies.flatMap((copy) => Object.values(copy.groups))).size).toBe(6);
    for (const copy of copies) {
      const bySource = (id: string) =>
        composition.layers.find((layer) => layer.id === copy.layers[id])!;
      expect(copy.groups.team).toBe(copy.groupId);
      expect(bySource(logo.id).mask?.sourceLayerId).toBe(copy.layers[mask.id]);
      expect(bySource(logo.id).groupId).toBe(copy.groups.badge);
      expect(bySource(f.title.id).groupId).toBe(copy.groups.smart);
      expect(bySource(f.title.id).modifiers?.[0]).toMatchObject({
        params: { target: { groupId: copy.groups.smart } },
      });
      expect(bySource(f.title.id).visualRules[0]).toMatchObject({
        hostGroupId: copy.groups.smart,
        actions: [{ targetGroupId: copy.groups.badge }],
      });
      expect(
        composition.layout.layerGroups?.find((group) => group.id === copy.groups.badge),
      ).toMatchObject({ parentGroupId: copy.groupId, color: '#342143', collapsed: true });
    }
    expect(session.undo(2).project).toEqual(grouping.project);
  });

  it('gives every nested live component a fresh instance and field map, and detaches partial copies', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const title = createLayerOfKind('text'),
      panel = createLayerOfKind('rectangle'),
      sibling = createLayerOfKind('ellipse');
    const field = createFieldDefinition('text', { key: 'headline', defaultValue: 'Title' });
    title.bindings = [{ fieldId: field.id, targetProperty: 'content' }];
    composition.layers.push(title, panel, sibling);
    composition.dataFields.push(field);
    const session = new AuthoringSession(project, 'nested-linked');
    const original = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'save_component',
          layerIds: [title.id, panel.id],
          name: 'Subtitle',
          id: 'subtitle',
        },
        {
          type: 'group_layers',
          layerIds: [title.id, panel.id, sibling.id],
          name: 'Row',
          id: 'row',
        },
      ],
    });
    const initial = original.project.compositions[0]!.layers.find(
      (layer) => layer.id === title.id,
    )!;
    const result = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'duplicate_group',
          source: { groupId: 'row' },
          count: 2,
          transformOffset: { x: 12, y: 27 },
          fieldKeyRewrite: { from: 'headline', to: 'headline_{n}' },
        },
      ],
    });
    expect(result.validation.valid).toBe(true);
    const copies = result.summary.duplicateGroups[0]!.copies;
    const layers = result.project.compositions[0]!.layers;
    const instanceIds = new Set([initial.componentLink!.instanceId]);
    for (const [index, copy] of copies.entries()) {
      const copiedTitle = layers.find((layer) => layer.id === copy.layers[title.id])!;
      const copiedPanel = layers.find((layer) => layer.id === copy.layers[panel.id])!;
      const link = copiedTitle.componentLink!;
      expect(link.instanceId).toBe(copiedPanel.componentLink?.instanceId);
      expect(link.componentId).toBe(initial.componentLink!.componentId);
      expect(link.offset).toEqual({ x: (index + 1) * 12, y: (index + 1) * 27 });
      expect(link.baseline?.id).toBe(copiedTitle.id);
      expect(link.baseline?.bindings[0]?.fieldId).toBe(copy.fields[field.id]);
      expect(copiedTitle.bindings[0]?.fieldId).toBe(copy.fields[field.id]);
      expect(link.overridePaths).not.toContain('/bindings');
      instanceIds.add(link.instanceId);
    }
    expect(instanceIds.size).toBe(3);
    const partial = session.apply({
      expectedRevision: 2,
      operations: [
        { type: 'duplicate_group', source: { layerIds: [panel.id] }, count: 1, bindings: 'share' },
      ],
    });
    expect(partial.project.compositions[0]!.layers.at(-1)?.componentLink).toBeNull();
  });

  it('rejects flattened subgroup copies and allows a complete group target copy without widening', () => {
    const f = fixture();
    const outside = createLayerOfKind('rectangle');
    outside.groupId = 'outside';
    f.composition.layers.push(outside);
    addLayerModifier(f.title, 'hide-empty', {
      source: { kind: 'layer', layerId: f.title.id, property: 'content' },
      target: { kind: 'group', groupId: 'smart' },
    });
    const session = new AuthoringSession(f.project, 'modifier-groups');
    expect(() =>
      session.apply({
        expectedRevision: 0,
        operations: [
          {
            type: 'duplicate_group',
            source: { layerIds: f.composition.layers.map((layer) => layer.id) },
            count: 1,
            bindings: 'share',
          },
        ],
      }),
    ).toThrow(/widen/);
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'duplicate_group', source: { groupId: 'smart' }, count: 1, bindings: 'share' },
      ],
    });
    const copy = result.summary.duplicateGroups[0]!.copies[0]!,
      title = result.project.compositions[0]!.layers.find(
        (layer) => layer.id === copy.layers[f.title.id],
      )!;
    expect(title.modifiers?.[0]).toMatchObject({ params: { target: { groupId: copy.groupId } } });
  });
});
