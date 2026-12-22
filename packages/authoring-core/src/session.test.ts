import { describe, expect, it } from 'vitest';
import {
  computeKeyframeFrames,
  createFieldDefinition,
  createLayerOfKind,
  createLayerKeyframe,
  createLayerVisualRule,
  defaultTransformForRole,
  createProject,
  createMediaCue,
  createMediaPaint,
  getEffectStack,
  getLayerPropertyValueAtFrame,
  getLayerTransformAtFrame,
  buildComponentDefinition,
  instantiateComponentDefinition,
  linkExistingComponentLayers,
} from '@ograf-editor/scene-model';
import { AuthoringSession, RevisionConflictError } from './session';

describe('AuthoringSession', () => {
  it('keeps the authored export key on the source when duplicating layers through MCP', () => {
    const project = createProject();
    const source = createLayerOfKind('text');
    source.keyframes = [createLayerKeyframe(0, defaultTransformForRole('text', 'step'))];
    source.exportKey = 'scoreline';
    project.compositions[0]!.layers.push(source);
    const session = new AuthoringSession(project);
    const result = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'duplicate_group', source: { layerIds: [source.id] }, count: 1 }],
    });
    expect(result.project.compositions[0]!.layers.map((layer) => layer.exportKey)).toEqual([
      'scoreline',
      undefined,
    ]);
  });

  it('keeps accepted Studio prompts across stale editor updates and scene undo or redo', () => {
    const project = createProject({ name: 'Original' });
    const session = new AuthoringSession(project);
    const initial = { id: 'initial', text: 'Create a news lower third.' };
    const followUp = { id: 'follow-up', text: 'Change it to blue.' };
    expect(session.recordAuthoringPrompt(project.id, initial)).toBe(1);
    const edit = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'set_project_metadata', name: 'Edited' }],
    });
    expect(session.recordAuthoringPrompt(project.id, followUp)).toBe(3);
    expect(session.recordAuthoringPrompt(project.id, followUp)).toBe(3);
    expect(() => session.recordAuthoringPrompt('another-project', followUp)).toThrow(/changed/);
    expect(session.undo(3).project).toMatchObject({
      name: 'Original',
      authoringPrompts: [initial, followUp],
    });
    expect(session.redo(4).project).toMatchObject({
      name: 'Edited',
      authoringPrompts: [initial, followUp],
    });
    expect(session.replaceExternal(edit.project).project.authoringPrompts).toEqual([
      initial,
      followUp,
    ]);
  });
  it('authors text on an editable path atomically and protects supported combinations', () => {
    const project = createProject();
    const path = createLayerOfKind('path');
    const text = createLayerOfKind('text');
    project.compositions[0]!.layers.push(path, text);
    const session = new AuthoringSession(project);
    const link = { sourceLayerId: path.id, startOffset: 12, alignment: 'center' as const };
    const result = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'set_layer_layout', layerId: text.id, textPath: link }],
    });
    expect(
      result.project.compositions[0]!.layers.find((item) => item.id === text.id)?.textPath,
    ).toEqual(link);
    expect(() =>
      session.apply({
        expectedRevision: 1,
        operations: [{ type: 'remove_layer', layerId: path.id }],
      }),
    ).toThrow(/Choose a path/);
    expect(() =>
      session.apply({
        expectedRevision: 1,
        operations: [{ type: 'update_element', layerId: text.id, patch: { content: 'one\ntwo' } }],
      }),
    ).toThrow(/single line/);
    const cleared = session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'set_layer_layout', layerId: text.id, textPath: null },
        { type: 'remove_layer', layerId: path.id },
      ],
    });
    expect(
      cleared.project.compositions[0]!.layers.find((item) => item.id === text.id)?.textPath,
    ).toBeNull();
  });
  it.each(['create_clock', 'create_countdown'] as const)(
    'replays seeded %s recipe with identical IDs and clock data',
    (type) => {
      const session = new AuthoringSession(createProject());
      const operations = [
        {
          type,
          name: 'Stable',
          identitySeed: 'recipe-12345678-1234-4567-8912-123456789012',
          referenceTimeMs: 1700000000000,
        },
      ] as const;
      const projected = session.apply({
        expectedRevision: 0,
        operations: [...operations],
        dryRun: true,
      });
      const committed = session.apply({ expectedRevision: 0, operations: [...operations] });
      expect(committed.project).toEqual(projected.project);
      expect(committed.summary.generatedIds).toEqual(projected.summary.generatedIds);
    },
  );
  it('updates a component with a newly added mask in place and restores it exactly through undo/redo', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const panel = createLayerOfKind('rectangle');
    panel.keyframes = [createLayerKeyframe(0, defaultTransformForRole('rectangle', 'step'))];
    panel.name = 'Panel';
    composition.layers.push(panel);
    const asset = buildComponentDefinition(composition, [panel.id], 'Panel component');
    composition.components.push(asset);
    const original = linkExistingComponentLayers(composition, asset, [panel.id]);
    const sibling = instantiateComponentDefinition(composition, asset);
    composition.layers.push(...sibling.layers);
    const mask = createLayerOfKind('rectangle');
    mask.keyframes = [createLayerKeyframe(0, defaultTransformForRole('rectangle', 'step'))];
    mask.name = 'New mask';
    composition.layers.push(mask);
    panel.mask = { sourceLayerId: mask.id, mode: 'alpha', inverted: false };
    const session = new AuthoringSession(project, 'component-new-child-update');
    const before = session.snapshot().project;
    const updated = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'update_component_from_layers',
          componentId: asset.id,
          layerIds: [panel.id, mask.id],
        },
      ],
    });
    expect(updated.validation.errors).toEqual([]);
    const after = updated.project;
    const result = after.compositions[0]!;
    expect(result.layers.filter((layer) => layer.id === mask.id)).toHaveLength(1);
    expect(result.layers.find((layer) => layer.id === mask.id)!.componentLink).toMatchObject({
      instanceId: original.instanceId,
      sourceLayerId: mask.id,
    });
    const siblingMask = result.layers.filter(
      (layer) =>
        layer.componentLink?.instanceId === sibling.instanceId &&
        layer.componentLink.sourceLayerId === mask.id,
    );
    expect(siblingMask).toHaveLength(1);
    expect(
      result.layers.find((layer) => layer.id === sibling.layerIds[panel.id])!.mask?.sourceLayerId,
    ).toBe(siblingMask[0]!.id);
    expect(session.undo(1).project).toEqual(before);
    expect(session.redo(2).project).toEqual(after);
    const repeated = session.apply({
      expectedRevision: 3,
      operations: [
        {
          type: 'update_component_from_layers',
          componentId: asset.id,
          layerIds: [panel.id, mask.id],
        },
      ],
    });
    expect(repeated.project).toEqual(after);
  });
  it('authors one synchronized effects stack across a persistent canvas group', () => {
    const project = createProject(),
      composition = project.compositions[0]!,
      first = createLayerOfKind('rectangle'),
      second = createLayerOfKind('text');
    first.groupId = 'score-group';
    second.groupId = 'score-group';
    composition.layers.push(first, second);
    const session = new AuthoringSession(project, 'group-effects');
    const added = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_effect',
          groupId: 'score-group',
          effectType: 'glow',
          patch: { enabled: true, params: { radius: 12 } },
        },
      ],
    });
    const effectId = added.summary.generatedIds.find((entry) => entry.kind === 'effect')!.id;
    expect(
      added.project.compositions[0]!.layers.map(
        (layer) => getEffectStack(layer.effects).find((effect) => effect.id === effectId)?.params,
      ),
    ).toEqual([
      { radius: 12, color: '#a8d8ff', opacity: 0.5 },
      { radius: 12, color: '#a8d8ff', opacity: 0.5 },
    ]);

    const updated = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'update_effect',
          groupId: 'score-group',
          effectId,
          patch: { params: { radius: 24 } },
        },
      ],
    });
    expect(
      updated.project.compositions[0]!.layers.map(
        (layer) =>
          getEffectStack(layer.effects).find((effect) => effect.id === effectId)?.params.radius,
      ),
    ).toEqual([24, 24]);

    const removed = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'remove_effect', groupId: 'score-group', effectId }],
    });
    expect(
      removed.project.compositions[0]!.layers.every(
        (layer) => !getEffectStack(layer.effects).some((effect) => effect.id === effectId),
      ),
    ).toBe(true);
  });

  it('authors, updates, and removes composition-level Media Cues', () => {
    const session = new AuthoringSession(createProject(), 'media-cue');
    const { id: _id, ...cue } = createMediaCue({
      name: 'Program',
      sources: [{ id: 'live', name: 'Program live', kind: 'live', tag: 'program.live' }],
      activeSourceId: 'live',
      trigger: { type: 'manual' },
    });
    const added = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_media_cue', cue }],
    });
    const cueId = added.summary.generatedIds.find((item) => item.kind === 'media-cue')!.id;
    expect(added.project.compositions[0]!.mediaCues[0]).toMatchObject({
      id: cueId,
      name: 'Program',
      trigger: { type: 'manual' },
    });
    expect(added.project).toMatchObject({ supportsRealTime: true, supportsNonRealTime: false });
    const updated = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'update_media_cue',
          cueId,
          patch: {
            trigger: { type: 'timeline', startFrame: 6 },
            transition: {
              type: 'crossfade',
              durationFrames: 8,
              audio: 'crossfade',
              onFailure: 'keep-current',
            },
          },
        },
      ],
    });
    expect(updated.project.compositions[0]!.mediaCues[0]).toMatchObject({
      trigger: { type: 'timeline', startFrame: 6 },
      transition: { type: 'crossfade', durationFrames: 8 },
    });
    const removed = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'remove_media_cue', cueId }],
    });
    expect(removed.project.compositions[0]!.mediaCues).toEqual([]);
  });

  it('preserves older saved live bindings while preventing new custom tags from becoming pins', () => {
    const project = createProject({ supportsNonRealTime: false });
    const c = project.compositions[0]!;
    const legacy = { kind: 'live', tag: 'studio.legacy' } as const;
    const layer = createLayerOfKind('rectangle');
    layer.keyframes = [createLayerKeyframe(0, defaultTransformForRole('rectangle', 'step'))];
    Object.assign(layer.element, { fill: createMediaPaint({ source: legacy }) });
    c.layers.push(layer);
    const cue = createMediaCue({
      activeSourceId: 'legacy',
      sources: [{ ...legacy, id: 'legacy', name: 'Existing' }],
    });
    c.mediaCues.push(cue);
    const session = new AuthoringSession(project, 'live-inputs');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'update_element',
          layerId: layer.id,
          patch: { fill: { type: 'media', source: legacy, fit: 'contain' } },
        },
        {
          type: 'update_media_cue',
          cueId: cue.id,
          patch: {
            sources: [
              ...cue.sources,
              { kind: 'live', id: 'custom', name: 'Custom', tag: 'Local Camera' },
              { kind: 'live', id: 'slot', name: 'Slot', tag: 'TextureInput16' },
            ],
          },
        },
        {
          type: 'set_composition',
          backgroundPaint: createMediaPaint({ source: { kind: 'live', tag: 'custom' } }),
        },
        {
          type: 'add_layer',
          kind: 'rectangle',
          element: { fill: { type: 'media', source: { kind: 'live', tag: 'new.feed' } } },
        },
      ],
    });
    const updated = result.project.compositions[0]!;
    expect(updated.layers[0]!.element).toMatchObject({ fill: { source: legacy, fit: 'contain' } });
    expect(updated.layers[0]!.element).not.toHaveProperty('fill.source.inputType');
    expect(updated.mediaCues[0]!.sources[0]).toEqual(cue.sources[0]);
    expect(updated.mediaCues[0]!.sources[1]).toMatchObject({ inputType: 'other' });
    expect(updated.mediaCues[0]!.sources[2]).toMatchObject({ inputType: 'nodos' });
    expect(updated.backgroundPaint).toMatchObject({ source: { inputType: 'other' } });
    expect(updated.layers[1]!.element).toMatchObject({ fill: { source: { inputType: 'other' } } });
  });

  it.each(['nodos', 'other'] as const)(
    'uses real-time playback for %s inputs applied through linked components',
    (inputType) => {
      const project = createProject();
      const composition = project.compositions[0]!;
      const panel = createLayerOfKind('rectangle');
      panel.keyframes = [createLayerKeyframe(0, defaultTransformForRole('rectangle', 'step'))];
      composition.layers.push(panel);
      const definition = buildComponentDefinition(composition, [panel.id], 'Camera window');
      composition.components.push(definition);
      linkExistingComponentLayers(composition, definition, [panel.id]);
      const session = new AuthoringSession(project, 'component-source');
      const source = {
        kind: 'live',
        inputType,
        tag: inputType === 'nodos' ? 'TextureInput9' : 'Desk camera',
      };
      const result = session.apply({
        expectedRevision: 0,
        operations: [
          {
            type: 'update_component_layer',
            componentId: definition.id,
            sourceLayerId: definition.layers[0]!.id,
            patch: { element: { fill: { type: 'media', source } } },
          },
        ],
      });
      expect(result.validation.errors).toEqual([]);
      expect(result.project).toMatchObject({ supportsRealTime: true, supportsNonRealTime: false });
      expect(result.project.compositions[0]!.layers[0]!.element).toMatchObject({
        fill: { source },
      });
      expect(session.undo(1).project.supportsNonRealTime).toBe(project.supportsNonRealTime);
    },
  );

  it('keeps the input type and Studio label when removing a live fallback asset', () => {
    const session = new AuthoringSession(createProject(), 'live-fallback');
    const asset = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_asset', name: 'poster.png', mimeType: 'image/png', data: 'AAAA' }],
    });
    const assetId = asset.project.compositions[0]!.assets[0]!.id;
    const source = {
      kind: 'live',
      inputType: 'other',
      tag: 'TextureInput2',
      studioLabel: 'North camera',
    };
    const added = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'add_layer',
          kind: 'rectangle',
          element: { fill: { type: 'media', source: { ...source, fallback: 'asset:' + assetId } } },
        },
      ],
    });
    expect(added.validation.valid).toBe(true);
    const layerId = added.project.compositions[0]!.layers[0]!.id;
    const reroute = (expectedRevision: number, input: Record<string, unknown>) =>
      session.apply({
        expectedRevision,
        operations: [
          { type: 'update_element', layerId, patch: { fill: { type: 'media', source: input } } },
        ],
      }).project.compositions[0]!.layers[0]!.element;
    expect(reroute(2, { kind: 'live', tag: source.tag, inputType: 'nodos' })).toMatchObject({
      fill: { source: { inputType: 'nodos', fallback: 'asset:' + assetId } },
    });
    expect(reroute(3, source)).toMatchObject({
      fill: { source: { ...source, fallback: 'asset:' + assetId } },
    });
    const removed = session.apply({
      expectedRevision: 4,
      operations: [{ type: 'remove_asset', assetId, force: true }],
    });
    const element = removed.project.compositions[0]!.layers[0]!.element;
    expect(element).toMatchObject({ fill: { source } });
    expect(element).not.toHaveProperty('fill.source.fallback');
  });

  it('authors packaged audio layers and protects referenced assets', () => {
    const session = new AuthoringSession(createProject(), 'audio');
    const setup = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'set_project_metadata', supportsNonRealTime: false },
        {
          type: 'add_asset',
          name: 'Theme.mp3',
          mimeType: 'audio/mpeg',
          data: 'AAAA',
        },
      ],
    });
    const assetId = setup.summary.generatedIds.find((item) => item.kind === 'asset')!.id;
    const added = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'add_layer',
          kind: 'audio',
          name: 'Theme',
          element: {
            src: `asset:${assetId}`,
            volume: 0.75,
            trimStartMs: 500,
            trimEndMs: 2_500,
            timelineStartMs: 1_000,
          },
        },
      ],
    });
    expect(added.project.compositions[0]!.assets[0]).toMatchObject({
      id: assetId,
      kind: 'audio',
      mimeType: 'audio/mpeg',
    });
    expect(added.project.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'audio',
      src: `asset:${assetId}`,
      volume: 0.75,
      trimStartMs: 500,
      trimEndMs: 2_500,
      timelineStartMs: 1_000,
    });
    expect(() =>
      session.apply({
        expectedRevision: 2,
        operations: [{ type: 'remove_asset', assetId }],
      }),
    ).toThrow(/while referenced/);
    const removed = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'remove_asset', assetId, force: true }],
    });
    expect(removed.project.compositions[0]!.assets).toEqual([]);
    expect(removed.project.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'audio',
      src: null,
    });
  });

  it('authors typed visual rules against existing fields', () => {
    const project = createProject();
    const field = createFieldDefinition('text', { key: 'result', label: 'Result' });
    project.compositions[0]!.dataFields.push(field);
    const session = new AuthoringSession(project, 'visual-rules');
    const added = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Medal' }],
    });
    const layerId = added.summary.generatedIds[0]!.id;
    const ruled = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'set_layer_visual_rules',
          layerId,
          rules: [
            {
              id: 'gold-rule',
              name: 'Gold treatment',
              enabled: true,
              fieldId: field.id,
              sourcePath: [],
              operator: 'equals',
              value: 'GOLD',
              actions: [{ type: 'property', targetProperty: 'fill', value: '#d4af37' }],
            },
          ],
        },
      ],
    });
    expect(ruled.project.compositions[0]!.layers[0]!.visualRules[0]).toMatchObject({
      id: 'gold-rule',
      fieldId: field.id,
      operator: 'equals',
    });
  });

  it('persists thumbnail frame preferences through metadata edits and undo', () => {
    const session = new AuthoringSession(createProject(), 'thumbnail');
    expect(
      session.apply({
        expectedRevision: 0,
        operations: [{ type: 'set_project_metadata', thumbnailFrame: 18 }],
      }).project.thumbnailFrame,
    ).toBe(18);
    expect(
      session.apply({
        expectedRevision: 1,
        operations: [{ type: 'set_project_metadata', thumbnailFrame: null }],
      }).project.thumbnailFrame,
    ).toBeNull();
    expect(session.undo(2).project.thumbnailFrame).toBe(18);
  });
  it('converts and edits paths atomically with normal undo and unchanged lifecycle keys', () => {
    const session = new AuthoringSession(createProject(), 'path-edit-test');
    const added = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle' }],
    });
    const original = added.project.compositions[0]!.layers[0]!;
    const converted = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'edit_path', layerId: original.id, edit: { action: 'convert' } }],
    });
    const path = converted.project.compositions[0]!.layers[0]!.element;
    if (path.type !== 'path') throw new Error('Expected converted path');
    const moved = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'edit_path',
          layerId: original.id,
          edit: { action: 'move', expectedD: path.d, contour: 0, node: 0, x: 50, y: 25 },
        },
      ],
    });
    expect(moved.project.compositions[0]!.layers[0]!.keyframes).toEqual(original.keyframes);
    expect(() =>
      session.apply({
        expectedRevision: 3,
        operations: [
          { type: 'rename_layer', layerId: original.id, name: 'Should roll back' },
          {
            type: 'edit_path',
            layerId: original.id,
            edit: { action: 'move', expectedD: path.d, contour: 0, node: 0, x: 80, y: 25 },
          },
        ],
      }),
    ).toThrow(/geometry changed/);
    expect(session.undo(3).project).toEqual(converted.project);
  });
  it('updates parametric paths atomically and detaches them on a raw geometry edit', () => {
    const session = new AuthoringSession(createProject(), 'parametric-path-edit');
    const added = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_layer',
          kind: 'donut',
          id: 'ring',
          element: { type: 'path', fill: '#ff8800' },
        },
      ],
    });
    const path = added.project.compositions[0]!.layers[0]!.element;
    if (path.type !== 'path') throw new Error('Expected a donut path');
    expect(path).toMatchObject({
      fill: '#ff8800',
      fillRule: 'evenodd',
      parametricShape: { kind: 'donut', holeRatio: 0.5 },
    });

    expect(() =>
      session.apply({
        expectedRevision: 1,
        operations: [
          {
            type: 'update_element',
            layerId: 'ring',
            patch: { parametricShape: { kind: 'donut', holeRatio: 2 } },
          },
        ],
      }),
    ).toThrow(/hole/i);

    const edited = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'update_element',
          layerId: 'ring',
          patch: { parametricShape: { kind: 'donut', holeRatio: 0.7 }, strokeWidth: 2 },
        },
      ],
    });
    const resized = edited.project.compositions[0]!.layers[0]!.element;
    if (resized.type !== 'path') throw new Error('Expected an edited donut path');
    expect(resized).toMatchObject({
      fill: '#ff8800',
      strokeWidth: 2,
      parametricShape: { kind: 'donut', holeRatio: 0.7 },
    });
    expect(resized.d).not.toBe(path.d);

    const d = 'M0 0 L100 0 L0 100 Z';
    const freeform = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'update_element', layerId: 'ring', patch: { d } }],
    }).project.compositions[0]!.layers[0]!.element;
    expect(freeform).toMatchObject({ d, fill: '#ff8800' });
    expect(freeform).not.toHaveProperty('parametricShape');
    expect(session.undo(3).project).toEqual(edited.project);
  });
  it('restores pre-pack styles on removal and reinstates the pack with undo', () => {
    const session = new AuthoringSession(createProject(), 'remove-pack');
    const applied = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle' },
        { type: 'apply_style_pack', stylePack: 'sports' },
      ],
    });
    const removed = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'remove_style_pack' }],
    });
    expect(removed.project.compositions[0]!.designSystem.tokens).toEqual([]);
    expect(removed.project.compositions[0]!.layers[0]!.element).toEqual(
      createLayerOfKind('rectangle').element,
    );
    expect(session.undo(2).project).toEqual(applied.project);
  });
  it('applies a multi-operation edit atomically with generated ids and one undo', () => {
    const session = new AuthoringSession(createProject(), 'test-session');
    const result = session.apply({
      expectedRevision: 0,
      reason: 'Build a title card',
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'Background' },
        { type: 'add_layer', kind: 'text', name: 'Headline' },
      ],
    });

    expect(result.revision).toBe(1);
    expect(result.summary.generatedIds).toHaveLength(2);
    expect(result.project.compositions[0]!.layers.map((layer) => layer.name)).toEqual([
      'Background',
      'Headline',
    ]);
    expect(
      result.project.compositions[0]!.layers.flatMap((layer) =>
        layer.keyframes.map((keyframe) => keyframe.transform.opacity),
      ),
    ).toEqual([1, 1, 1, 1, 1, 1]);

    const undone = session.undo(1);
    expect(undone.revision).toBe(2);
    expect(undone.project.compositions[0]!.layers).toHaveLength(0);
  });

  it('uses square shape insertion defaults while preserving explicit non-square geometry', () => {
    const session = new AuthoringSession(createProject(), 'shape-defaults');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle' },
        { type: 'add_layer', kind: 'ellipse' },
        {
          type: 'add_layer',
          kind: 'rectangle',
          name: 'Explicit panel',
          transform: { width: 480, height: 96 },
        },
      ],
    });
    const [square, circle, panel] = result.project.compositions[0]!.layers;

    for (const layer of [square!, circle!]) {
      expect(layer.keyframes).toHaveLength(3);
      expect(layer.keyframes.every(({ transform }) => transform.width === transform.height)).toBe(
        true,
      );
      expect(layer.keyframes[0]!.transform).toMatchObject({ width: 200, height: 200 });
    }
    expect(panel!.keyframes.every(({ transform }) => transform.width === 480)).toBe(true);
    expect(panel!.keyframes.every(({ transform }) => transform.height === 96)).toBe(true);
  });

  it('materializes and semantically edits a lower third as one portable transaction', () => {
    const session = new AuthoringSession(createProject(), 'semantic-recipe-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'create_lower_third',
          name: 'Election Result',
          content: { headline: 'District 4', subheadline: 'Counting complete' },
        },
      ],
    });

    expect(created.summary.semanticBlocks[0]).toMatchObject({
      recipe: 'lower-third',
      name: 'Election Result',
    });
    expect(created.project.compositions[0]!.layers).toHaveLength(5);
    expect(created.summary.generatedIds.filter((entry) => entry.kind === 'layer')).toHaveLength(5);

    const headline = created.project.compositions[0]!.layers.find(
      (layer) => layer.semantics.role === 'headline',
    )!;
    const edited = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'set_layer_semantics',
          layerId: headline.id,
          patch: { tags: ['primary', ' election ', 'primary'], description: 'Main result label' },
        },
      ],
    });
    expect(
      edited.project.compositions[0]!.layers.find((layer) => layer.id === headline.id)!.semantics,
    ).toMatchObject({ tags: ['primary', 'election'], description: 'Main result label' });
  });

  it('applies one immutable style-pack definition as editable portable tokens', () => {
    const session = new AuthoringSession(createProject(), 'style-pack-session');
    session.apply({
      expectedRevision: 0,
      operations: [{ type: 'create_lower_third', name: 'Styled Lower Third' }],
    });
    const styled = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'apply_style_pack', stylePack: 'sports' }],
    });
    const composition = styled.project.compositions[0]!;

    expect(styled.summary.stylePacks[0]).toMatchObject({
      packId: 'sports',
      name: 'Sports',
      affectedLayerIds: expect.arrayContaining(composition.layers.map((layer) => layer.id)),
    });
    expect(composition.designSystem.name).toBe('Sports Brand Kit');
    expect(composition.designSystem.tokens.length).toBeGreaterThan(20);
    expect(
      styled.summary.generatedIds.filter((entry) => entry.kind === 'design-token'),
    ).toHaveLength(0); // The starter already installed Brand Kit tokens; changing packs reuses IDs.
    expect(
      composition.layers.find((layer) => layer.semantics.role === 'headline')?.element,
    ).toMatchObject({ type: 'text', fontSize: 68, fontWeight: 900 });
    expect(styled.validation.valid).toBe(true);
  });

  it('materializes bug, ticker, scoreboard, and clock recipes with complete mappings', () => {
    const session = new AuthoringSession(createProject(), 'broadcast-recipe-session');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'create_bug', name: 'Live Bug', stylePack: 'news' },
        { type: 'create_ticker', name: 'Headlines', speedPixelsPerSecond: 240 },
        { type: 'create_scoreboard', name: 'Match', stylePack: 'sports' },
        { type: 'create_clock', name: 'Local Time' },
      ],
    });

    expect(result.summary.semanticBlocks.map((block) => block.recipe)).toEqual([
      'bug',
      'ticker',
      'scoreboard',
      'clock',
    ]);
    expect(
      result.summary.semanticBlocks.every(
        (block) =>
          Object.keys(block.layers).length > 0 &&
          (block.recipe === 'clock' || Object.keys(block.fields).length > 0),
      ),
    ).toBe(true);
    const ticker = result.summary.semanticBlocks.find((block) => block.recipe === 'ticker')!;
    const crawl = result.project.compositions[0]!.layers.find(
      (layer) => layer.id === ticker.layers.crawl,
    )!;
    expect(crawl.element.type === 'ticker' && crawl.element.speedPixelsPerSecond).toBe(240);
    expect(result.validation.valid).toBe(true);
  });

  it('rejects stale agent writes', () => {
    const session = new AuthoringSession(createProject(), 'test-session');
    session.apply({
      expectedRevision: 0,
      operations: [{ type: 'set_project_metadata', name: 'First' }],
    });

    expect(() =>
      session.apply({
        expectedRevision: 0,
        operations: [{ type: 'set_project_metadata', name: 'Stale' }],
      }),
    ).toThrow(RevisionConflictError);
  });

  it('creates, edits, and ungroups timeline-only groups without changing layer order', () => {
    const session = new AuthoringSession(createProject(), 'timeline-group-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'Panel' },
        { type: 'add_layer', kind: 'text', name: 'Headline' },
      ],
    });
    const layerIds = created.summary.generatedIds.map((entry) => entry.id);
    const grouped = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'create_timeline_group',
          layerIds,
          name: 'Lower Third',
          color: '#31b7d4',
        },
      ],
    });
    const groupId = grouped.summary.generatedIds.find(
      (entry) => entry.kind === 'timeline-group',
    )!.id;
    expect(grouped.project.compositions[0]!.layout.timelineFolders).toEqual([
      { id: groupId, name: 'Lower Third', color: '#31b7d4', layerIds },
    ]);
    expect(grouped.project.compositions[0]!.layers.map((layer) => layer.id)).toEqual(layerIds);

    const edited = session.apply({
      expectedRevision: 2,
      operations: [
        { type: 'rename_timeline_group', groupId, name: 'Titles' },
        { type: 'set_timeline_group_color', groupId, color: '#f09a3e' },
      ],
    });
    expect(edited.project.compositions[0]!.layout.timelineFolders[0]).toMatchObject({
      name: 'Titles',
      color: '#f09a3e',
    });

    const ungrouped = session.apply({
      expectedRevision: 3,
      operations: [{ type: 'ungroup_timeline_group', groupId }],
    });
    expect(ungrouped.project.compositions[0]!.layout.timelineFolders).toEqual([]);
    expect(ungrouped.project.compositions[0]!.layers.map((layer) => layer.id)).toEqual(layerIds);
  });

  it('supports independent property keys without touching other tracks', () => {
    const session = new AuthoringSession(createProject(), 'test-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const keyed = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'set_property_key', layerId, property: 'x', frame: 7, value: 720 }],
    });
    const layer = keyed.project.compositions[0]!.layers[0]!;

    expect(layer.animationTracks.x?.some((key) => key.frame === 7 && key.value === 720)).toBe(true);
    expect(layer.animationTracks.y?.some((key) => key.frame === 7)).toBe(false);
    expect(getLayerTransformAtFrame(layer, 7).x).toBe(720);
  });

  it('interpolates path strokes from zero and rejects invalid keys without changing the project', () => {
    const session = new AuthoringSession(createProject());
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'path', name: 'Mesh' }],
    });
    const layerId = created.project.compositions[0]!.layers[0]!.id;
    const track = {
      type: 'set_property_track' as const,
      layerId,
      property: 'strokeWidth' as const,
      keys: [
        { frame: 0, value: 0, easing: 'linear' as const },
        { frame: 10, value: 3, easing: 'linear' as const },
      ],
    };
    for (const value of [-1, Infinity, NaN]) {
      expect(() =>
        session.apply({
          expectedRevision: 1,
          operations: [{ ...track, keys: [track.keys[0]!, { frame: 10, value }] }],
        }),
      ).toThrow(/Mesh.*strokeWidth key 1.*finite and non-negative/);
      expect(session.revision).toBe(1);
    }
    const keyed = session.apply({ expectedRevision: 1, operations: [track] });
    expect(keyed.validation.valid).toBe(true);
    const path = keyed.project.compositions[0]!.layers[0]!;
    expect(getLayerPropertyValueAtFrame(path, 'strokeWidth', 5)).toBe(1.5);
    expect(getLayerPropertyValueAtFrame(path, 'strokeWidth', 0)).toBe(0);
  });

  it('authors text stroke fields and an independent non-negative width track', () => {
    const session = new AuthoringSession(createProject(), 'text-stroke-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_layer',
          kind: 'text',
          name: 'Outlined score',
        },
        { type: 'add_layer', kind: 'image', name: 'Unsupported image' },
      ],
    });
    const [textId, imageId] = created.summary.generatedIds.map((entry) => entry.id);
    const styled = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'update_element',
          layerId: textId!,
          patch: { strokeColor: '#001122', strokeWidth: 2 },
        },
      ],
    });
    expect(styled.project.compositions[0]!.layers[0]!.animationTracks.strokeWidth?.[0]?.value).toBe(
      2,
    );
    const keyed = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'set_property_track',
          layerId: textId!,
          property: 'strokeWidth',
          keys: [
            { frame: 0, value: 0, easing: 'linear' },
            { frame: 12, value: 6, easing: 'linear' },
          ],
        },
      ],
    });
    expect(keyed.project.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'text',
      strokeColor: '#001122',
      strokeWidth: 2,
    });
    expect(keyed.project.compositions[0]!.layers[0]!.animationTracks.strokeWidth).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ frame: 0, value: 0 }),
        expect.objectContaining({ frame: 12, value: 6 }),
      ]),
    );
    expect(() =>
      session.apply({
        expectedRevision: 3,
        operations: [
          {
            type: 'set_property_key',
            layerId: textId!,
            property: 'strokeWidth',
            frame: 6,
            value: -1,
          },
        ],
      }),
    ).toThrow('non-negative');
    expect(() =>
      session.apply({
        expectedRevision: 3,
        operations: [
          {
            type: 'set_property_key',
            layerId: imageId!,
            property: 'strokeWidth',
            frame: 6,
            value: 2,
          },
        ],
      }),
    ).toThrow('supported only by text and path layers');
    expect(session.revision).toBe(3);
  });

  it('updates authored transforms at every lifecycle frame and retains explicit frame scope', () => {
    const session = new AuthoringSession(createProject(), 'authored-transform-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Panel' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const authored = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'update_transform', layerId, patch: { x: 321, height: 40 } }],
    });
    const composition = authored.project.compositions[0]!;
    const layer = composition.layers[0]!;
    for (const { frame } of computeKeyframeFrames(composition)) {
      expect(getLayerTransformAtFrame(layer, frame)).toMatchObject({ x: 321, height: 40 });
    }

    const framed = session.apply({
      expectedRevision: 2,
      operations: [
        { type: 'update_transform', layerId, scope: 'frame', frame: 7, patch: { x: 777 } },
      ],
    });
    expect(getLayerTransformAtFrame(framed.project.compositions[0]!.layers[0]!, 7).x).toBe(777);
    expect(getLayerTransformAtFrame(framed.project.compositions[0]!.layers[0]!, 0).x).toBe(321);
  });

  it('warns when shrink-to-fit typography falls below the safe box ratio', () => {
    const session = new AuthoringSession(createProject(), 'shrink-warning-session');
    const result = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_layer',
          kind: 'text',
          name: 'Short box',
          transform: { height: 40 },
          element: { fontSize: 34, autoFit: 'shrink-to-fit' },
        },
      ],
    });
    expect(result.summary.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('Short box')]),
    );
    expect(result.summary.warnings[0]).toContain('1.176');
  });

  it('replaces whole property tracks and expands stagger templates atomically', () => {
    const session = new AuthoringSession(createProject(), 'track-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'One' },
        { type: 'add_layer', kind: 'rectangle', name: 'Two' },
      ],
    });
    const [one, two] = created.summary.generatedIds.map((entry) => entry.id);
    const keyed = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'set_property_track',
          layerId: one!,
          property: 'opacity',
          keys: [
            { frame: 0, value: 0, easing: 'linear' },
            { frame: 6, value: 1, easing: 'quad-out' },
            { frame: 18, value: 0, easing: 'quad-in' },
          ],
        },
        {
          type: 'stagger_property_track',
          layerIds: [one!, two!],
          property: 'x',
          frameOffset: 3,
          keys: [
            { frame: 0, value: -200, easing: 'linear' },
            { frame: 6, value: 100, easing: 'cubic-out' },
          ],
        },
      ],
    });
    const [firstLayer, secondLayer] = keyed.project.compositions[0]!.layers;

    expect(firstLayer!.animationTracks.opacity?.map((key) => [key.frame, key.value])).toEqual([
      [0, 0],
      [6, 1],
      [18, 0],
    ]);
    expect(firstLayer!.animationTracks.x?.map((key) => key.frame)).toEqual([0, 6]);
    expect(secondLayer!.animationTracks.x?.map((key) => key.frame)).toEqual([3, 9]);
    expect(secondLayer!.animationTracks.y?.some((key) => key.frame === 3)).toBe(false);
    expect(keyed.summary.generatedIds).toHaveLength(7);
    expect(keyed.summary.affectedFrames).toEqual([0, 3, 6, 9, 18]);
  });

  it('authors a deterministic local multi-property loop without changing lifecycle tracks', () => {
    const session = new AuthoringSession(createProject(), 'loop-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'text', name: 'Flashing title' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const before = created.project.compositions[0]!.layers[0]!.animationTracks;
    const looped = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'set_layer_loop',
          layerId,
          durationFrames: 20,
          activation: { type: 'lifecycle' },
        },
        {
          type: 'set_loop_property_track',
          layerId,
          property: 'opacity',
          keys: [
            { frame: 0, value: 0.2, easing: 'linear' },
            { frame: 10, value: 1, easing: 'sine-out' },
            { frame: 20, value: 0.2, easing: 'sine-in' },
          ],
        },
        {
          type: 'set_loop_property_track',
          layerId,
          property: 'width',
          keys: [
            { frame: 0, value: 400, easing: 'linear' },
            { frame: 10, value: 440, easing: 'back-out' },
            { frame: 20, value: 400, easing: 'quad-in' },
          ],
        },
        {
          type: 'set_loop_property_track',
          layerId,
          property: 'strokeWidth',
          keys: [
            { frame: 0, value: 0, easing: 'linear' },
            { frame: 10, value: 4, easing: 'sine-out' },
            { frame: 20, value: 0, easing: 'sine-in' },
          ],
        },
      ],
    });
    const layer = looped.project.compositions[0]!.layers[0]!;
    expect(layer.loop?.tracks.opacity?.map((key) => key.value)).toEqual([0.2, 1, 0.2]);
    expect(layer.loop?.tracks.width?.[1]).toMatchObject({ value: 440, easing: 'back-out' });
    expect(layer.loop?.tracks.strokeWidth?.[1]).toMatchObject({ value: 4, easing: 'sine-out' });
    expect(layer.animationTracks).toEqual(before);
    expect(looped.project.compositions[0]!.keyframes).toHaveLength(3);
    expect(looped.validation.valid).toBe(true);
  });

  it('persists layout metadata and bakes constraints and parent movement into tracks', () => {
    const session = new AuthoringSession(createProject(), 'layout-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'Parent' },
        { type: 'add_layer', kind: 'text', name: 'Child' },
      ],
    });
    const [parentId, childId] = created.summary.generatedIds.map((entry) => entry.id);
    const laidOut = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'set_composition_layout',
          patch: {
            showActionSafe: true,
            dimOutsideCanvas: true,
            snapToGrid: true,
            gridSize: 20,
          },
        },
        { type: 'add_canvas_guide', axis: 'vertical', position: 960 },
        {
          type: 'set_layer_layout',
          layerId: parentId!,
          groupId: 'lower-third',
          constraints: { horizontal: 'right', vertical: 'bottom' },
          autoLayout: {
            direction: 'horizontal',
            gap: 16,
            paddingLeft: 20,
            align: 'center',
            hugWidth: true,
          },
        },
        {
          type: 'set_layer_layout',
          layerId: childId!,
          groupId: 'lower-third',
          parentId: parentId!,
        },
        { type: 'update_transform', layerId: parentId!, frame: 12, patch: { x: 300, y: 250 } },
        { type: 'set_composition', width: 2020, height: 1180 },
      ],
    });
    const composition = laidOut.project.compositions[0]!;
    const parent = composition.layers.find((layer) => layer.id === parentId)!;
    const child = composition.layers.find((layer) => layer.id === childId)!;
    expect(composition.layout).toMatchObject({
      showActionSafe: true,
      dimOutsideCanvas: true,
      snapToGrid: true,
      gridSize: 20,
    });
    expect(composition.layout.guides[0]).toMatchObject({ axis: 'vertical', position: 960 });
    expect(getLayerTransformAtFrame(parent, 12)).toMatchObject({ x: 400, y: 350 });
    expect(getLayerTransformAtFrame(child, 12)).toMatchObject({ x: 300, y: 250 });
    expect(parent.autoLayout).toMatchObject({
      direction: 'horizontal',
      gap: 16,
      paddingLeft: 20,
      align: 'center',
      hugWidth: true,
    });

    session.apply({
      expectedRevision: 2,
      operations: [{ type: 'set_layer_layout', layerId: parentId!, isLocked: true }],
    });
    expect(() =>
      session.apply({
        expectedRevision: 3,
        operations: [{ type: 'update_transform', layerId: parentId!, frame: 12, patch: { x: 0 } }],
      }),
    ).toThrow('Layer is locked');
    expect(session.revision).toBe(3);
  });

  it('resizes and undoes absolute rule properties in the same operation as the canvas', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    layer.constraints = { horizontal: 'right', vertical: 'top-bottom' };
    layer.visualRules = [
      createLayerVisualRule({
        trigger: 'click',
        actions: [
          { type: 'property', targetProperty: 'layer.x', value: 24 },
          { type: 'property', targetProperty: 'layer.height', value: 108 },
        ],
      }),
    ];
    project.compositions[0]!.layers.push(layer);
    const session = new AuthoringSession(project);
    const result = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'set_composition', width: 2020, height: 1180 }],
    });
    expect(result.project.compositions[0]!.layers[0]!.visualRules![0]!.actions).toMatchObject([
      { value: 124 },
      { value: 208 },
    ]);
    expect(session.undo(1).project.compositions[0]!.layers[0]!.visualRules).toEqual(
      layer.visualRules,
    );
    expect(session.redo(2).project).toEqual(result.project);
  });

  it('restores resize precision after reload and respects keys edited on the smaller canvas', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    layer.constraints = { horizontal: 'scale', vertical: 'top-bottom' };
    layer.keyframes = [
      createLayerKeyframe(0, {
        ...defaultTransformForRole('rectangle', 'step'),
        x: -400,
        width: 75,
        height: 960,
      }),
    ];
    project.compositions[0]!.layers.push(layer);
    const session = new AuthoringSession(project);
    const compressed = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'set_composition', width: 1, height: 1 }],
    });
    expect(
      getLayerTransformAtFrame(compressed.project.compositions[0]!.layers[0]!, 0),
    ).toMatchObject({
      width: 1,
      height: 1,
    });

    const reopened = new AuthoringSession(JSON.parse(JSON.stringify(compressed.project)));
    const resized = reopened.apply({
      expectedRevision: 0,
      operations: [
        { type: 'update_transform', layerId: layer.id, frame: 0, patch: { x: 2 } },
        { type: 'set_composition', width: 1080, height: 1920 },
      ],
    });
    expect(getLayerTransformAtFrame(resized.project.compositions[0]!.layers[0]!, 0)).toMatchObject({
      x: 2160,
      width: 42,
      height: 1800,
    });
  });

  it('returns a dry-run project without changing the session revision', () => {
    const session = new AuthoringSession(createProject(), 'test-session');
    const result = session.apply({
      expectedRevision: 0,
      dryRun: true,
      operations: [{ type: 'add_layer', kind: 'text' }],
    });

    expect(result.dryRun).toBe(true);
    expect(result.project.compositions[0]!.layers).toHaveLength(1);
    expect(session.snapshot().project.compositions[0]!.layers).toHaveLength(0);
    expect(session.revision).toBe(0);
  });

  it('invalidates agent undo history when the human editor changes the base project', () => {
    const session = new AuthoringSession(createProject(), 'test-session');
    session.apply({
      expectedRevision: 0,
      operations: [{ type: 'set_project_metadata', name: 'Agent edit' }],
    });
    const editorProject = session.snapshot().project;
    editorProject.name = 'Human edit';
    session.replaceExternal(editorProject);

    expect(session.snapshot().project.name).toBe('Human edit');
    expect(() => session.undo(2)).toThrow('Nothing to undo');
  });

  it('initializes an editor baseline without creating a revision or history entry', () => {
    const session = new AuthoringSession(createProject(), 'editor-baseline-session');
    const browserProject = createProject();
    browserProject.name = 'Browser baseline';

    const initialized = session.initializeExternal(browserProject);

    expect(initialized.revision).toBe(0);
    expect(initialized.project.name).toBe('Browser baseline');
    expect(session.getChanges(0)).toEqual([]);
    expect(session.matchesExternal(browserProject)).toBe(true);
  });

  it('updates fields and refuses or atomically clears dependent bindings on removal', () => {
    const session = new AuthoringSession(createProject(), 'field-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'text', name: 'Bound headline' },
        {
          type: 'add_data_field',
          fieldType: 'text',
          key: 'headline',
          label: 'Headline',
        },
      ],
    });
    const layerId = created.summary.generatedIds.find((entry) => entry.kind === 'layer')!.id;
    const fieldId = created.summary.generatedIds.find((entry) => entry.kind === 'field')!.id;
    session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'set_layer_binding', layerId, binding: { fieldId, targetProperty: 'content' } },
        {
          type: 'update_data_field',
          fieldId,
          key: 'name',
          label: 'Name',
          defaultValue: 'Alex Morgan',
          required: true,
        },
      ],
    });

    expect(() =>
      session.apply({
        expectedRevision: 2,
        operations: [{ type: 'remove_data_field', fieldId }],
      }),
    ).toThrow(/Bound headline.*force=true/);
    expect(session.revision).toBe(2);

    const removed = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'remove_data_field', fieldId, force: true }],
    });
    expect(removed.summary.clearedBindings).toEqual([
      { layerId, layerName: 'Bound headline', fieldId },
    ]);
    expect(removed.project.compositions[0]!.dataFields).toHaveLength(0);
    expect(removed.project.compositions[0]!.layers[0]!.bindings).toEqual([]);
  });

  it('creates and retargets enriched GDD scalar fields atomically', () => {
    const session = new AuthoringSession(createProject(), 'gdd-field-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_data_field',
          fieldType: 'select',
          key: 'theme',
          label: 'Theme',
          description: 'Choose the on-air theme.',
          options: [
            { value: 'news', label: 'News' },
            { value: 'sport', label: 'Sport' },
          ],
          constraints: { maxLength: 12 },
          defaultValue: 'news',
          required: true,
        },
      ],
    });
    const field = created.project.compositions[0]!.dataFields[0]!;
    expect(field).toMatchObject({
      type: 'select',
      description: 'Choose the on-air theme.',
      options: [
        { value: 'news', label: 'News' },
        { value: 'sport', label: 'Sport' },
      ],
      constraints: { maxLength: 12 },
      defaultValue: 'news',
      required: true,
    });

    const updated = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'update_data_field',
          fieldId: field.id,
          fieldType: 'duration-ms',
          description: 'Countdown duration.',
          constraints: { minimum: 0, maximum: 60000, step: 1000 },
          defaultValue: 10000,
        },
      ],
    });
    expect(updated.project.compositions[0]!.dataFields[0]).toMatchObject({
      type: 'duration-ms',
      description: 'Countdown duration.',
      options: [],
      constraints: { minimum: 0, maximum: 60000, step: 1000 },
      defaultValue: 10000,
    });
  });

  it('sets a static layer blend mode through the shared flags operation', () => {
    const session = new AuthoringSession(createProject(), 'blend-mode-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Blend plate' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const blended = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'set_layer_flags', layerId, blendMode: 'screen' }],
    });
    expect(blended.project.compositions[0]!.layers[0]!.blendMode).toBe('screen');
  });

  it('creates and updates a bounded runtime collection atomically', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const field = createFieldDefinition('array', {
      key: 'leaderboard',
      items: createFieldDefinition('object', {
        key: 'item',
        properties: [createFieldDefinition('text', { key: 'name' })],
        defaultValue: { name: '' },
      }),
    });
    const layer = createLayerOfKind('text');
    layer.groupId = 'prototype';
    layer.bindings = [{ fieldId: field.id, targetProperty: 'content', sourcePath: ['name'] }];
    composition.dataFields = [field];
    composition.layers = [layer];
    const session = new AuthoringSession(project, 'runtime-collection-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'create_runtime_collection',
          fieldId: field.id,
          prototypeLayerIds: [layer.id],
          offsetPerItem: { x: 0, y: 60 },
          capacity: 5,
        },
      ],
    });
    const collectionId = created.summary.generatedIds.find(
      (generated) => generated.kind === 'runtime-collection',
    )!.id;
    expect(created.project.compositions[0]!.runtimeCollections[0]).toMatchObject({
      id: collectionId,
      capacity: 5,
      offsetPerItem: { x: 0, y: 60 },
    });
    expect(created.project.compositions[0]!.dataFields[0]!.constraints.maxItems).toBe(5);

    const updated = session.apply({
      expectedRevision: 1,
      operations: [{ type: 'update_runtime_collection', collectionId, capacity: 8 }],
    });
    expect(updated.project.compositions[0]!.runtimeCollections[0]!.capacity).toBe(8);
    expect(updated.project.compositions[0]!.dataFields[0]!.constraints.maxItems).toBe(8);
  });

  it('registers assets once and duplicates independent grouped layers with cloned fields', () => {
    const session = new AuthoringSession(createProject(), 'duplicate-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        {
          type: 'add_asset',
          name: 'Sun',
          mimeType: 'image/svg+xml',
          data: 'PHN2Zy8+',
        },
        { type: 'add_layer', kind: 'text', name: 'D1 High', transform: { x: 100 } },
        { type: 'add_data_field', fieldType: 'text', key: 'd1_high', label: 'Day 1 high' },
      ],
    });
    const layerId = created.summary.generatedIds.find((item) => item.kind === 'layer')!.id;
    const fieldId = created.summary.generatedIds.find((item) => item.kind === 'field')!.id;
    session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'set_layer_binding', layerId, binding: { fieldId, targetProperty: 'content' } },
      ],
    });
    const duplicateOperation = {
      type: 'duplicate_group' as const,
      source: { layerIds: [layerId] },
      count: 2,
      transformOffset: { x: 264 },
      namePattern: 'D{n} ',
      bindings: 'clone' as const,
      fieldKeyRewrite: { from: 'd1', to: 'd{n}' },
      labelRewrite: { from: 'Day 1', to: 'Day {n}' },
    };
    const projected = session.apply({
      expectedRevision: 2,
      dryRun: true,
      operations: [duplicateOperation],
    });
    expect(projected.summary.duplicateGroups[0]!.copies).toHaveLength(2);
    expect(session.revision).toBe(2);
    const duplicated = session.apply({
      expectedRevision: 2,
      operations: [duplicateOperation],
    });
    const composition = duplicated.project.compositions[0]!;
    expect(composition.assets).toHaveLength(1);
    expect(composition.layers.map((layer) => layer.name)).toEqual([
      'D1 High',
      'D2 High',
      'D3 High',
    ]);
    expect(composition.layers.map((layer) => getLayerTransformAtFrame(layer, 0).x)).toEqual([
      100, 364, 628,
    ]);
    expect(composition.dataFields.map((field) => field.key)).toEqual([
      'd1_high',
      'd2_high',
      'd3_high',
    ]);
    expect(new Set(composition.layers.map((layer) => layer.bindings[0]?.fieldId)).size).toBe(3);
    expect(duplicated.summary.duplicateGroups[0]!.copies).toHaveLength(2);
    session.apply({
      expectedRevision: 3,
      operations: [
        {
          type: 'duplicate_group',
          source: { layerIds: [layerId] },
          count: 1,
          frameOffset: 1,
          bindings: 'clear',
        },
      ],
    });
    session.apply({
      expectedRevision: 4,
      operations: [{ type: 'set_property_key', layerId, property: 'x', frame: 23, value: 999 }],
    });
    expect(() =>
      session.apply({
        expectedRevision: 5,
        operations: [
          {
            type: 'duplicate_group',
            source: { layerIds: [layerId] },
            count: 1,
            frameOffset: 2,
            bindings: 'clear',
          },
        ],
      }),
    ).toThrow(/outside 0../);
    expect(session.revision).toBe(5);
  });

  it('offsets authored duplicate keys while keeping lifecycle compatibility keys anchored', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    composition.transitions[0]!.durationFrames = 30;
    composition.transitions[1]!.durationFrames = 20;
    const session = new AuthoringSession(project, 'duplicate-frame-offset-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: Array.from({ length: 9 }, (_, index) => ({
        type: 'add_layer' as const,
        kind: 'rectangle' as const,
        name: `D1 Layer ${index + 1}`,
      })),
    });
    const sourceIds = created.summary.generatedIds.map((entry) => entry.id);
    session.apply({
      expectedRevision: 1,
      operations: sourceIds.map((layerId, index) => ({
        type: 'set_property_key' as const,
        layerId,
        property: 'x' as const,
        frame: 38,
        value: 500 + index,
      })),
    });

    const duplicated = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'duplicate_group',
          source: { layerIds: sourceIds },
          count: 6,
          frameOffset: 2,
          namePattern: 'D{n} ',
        },
      ],
    });

    const copies = duplicated.summary.duplicateGroups[0]!.copies;
    expect(copies).toHaveLength(6);
    const resultComposition = duplicated.project.compositions[0]!;
    copies.forEach((copy, copyIndex) => {
      const layer = resultComposition.layers.find(
        (candidate) => candidate.id === copy.layers[sourceIds[0]!],
      )!;
      const expectedAuthoredFrame = 38 + (copyIndex + 1) * 2;
      const frames = layer.animationTracks.x?.map((key) => key.frame) ?? [];
      expect(frames).toEqual(expect.arrayContaining([0, 30, 50]));
      expect(frames).toContain(expectedAuthoredFrame);
      expect(layer.animationTracks.x?.every((key) => key.frame <= 50)).toBe(true);
      expect(getLayerTransformAtFrame(layer, expectedAuthoredFrame).x).toBe(500);
    });
  });

  it('duplicates clip-parent relationships with remapped ids', () => {
    const session = new AuthoringSession(createProject(), 'clip-duplicate-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'D1 Body' },
        { type: 'add_layer', kind: 'text', name: 'D1 Label' },
      ],
    });
    const [parentId, childId] = created.summary.generatedIds.map((entry) => entry.id);
    session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'set_layer_layout', layerId: parentId!, clipChildren: true },
        { type: 'set_layer_layout', layerId: childId!, parentId: parentId! },
      ],
    });

    const result = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'duplicate_group',
          source: { layerIds: [parentId!, childId!] },
          count: 1,
          namePattern: 'D{n} ',
        },
      ],
    });
    const copy = result.summary.duplicateGroups[0]!.copies[0]!;
    const copiedParent = result.project.compositions[0]!.layers.find(
      (layer) => layer.id === copy.layers[parentId!],
    )!;
    const copiedChild = result.project.compositions[0]!.layers.find(
      (layer) => layer.id === copy.layers[childId!],
    )!;
    expect(copiedParent.clipChildren).toBe(true);
    expect(copiedChild.parentId).toBe(copiedParent.id);
  });

  it('warns when transition retiming leaves keys at moved or out-of-range frames', () => {
    const project = createProject();
    const transitionId = project.compositions[0]!.transitions[1]!.id;
    const session = new AuthoringSession(project, 'retime-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Animated panel' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    session.apply({
      expectedRevision: 1,
      operations: [{ type: 'set_property_key', layerId, property: 'x', frame: 24, value: 500 }],
    });
    const retimed = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'set_transition', transitionId, durationFrames: 4 }],
    });
    expect(retimed.summary.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('outside the new composition duration'),
        expect.stringContaining('moved lifecycle frame'),
      ]),
    );
  });

  it('saves and instantiates reusable components as independent standard layers', () => {
    const session = new AuthoringSession(createProject(), 'component-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [
        { type: 'add_layer', kind: 'rectangle', name: 'Panel' },
        { type: 'add_layer', kind: 'text', name: 'Label' },
      ],
    });
    const layerIds = created.summary.generatedIds.map((entry) => entry.id);
    const saved = session.apply({
      expectedRevision: 1,
      operations: [
        { type: 'save_component', layerIds, name: 'Score row', id: 'component-score-row' },
      ],
    });
    expect(saved.project.compositions[0]!.components[0]).toMatchObject({
      id: 'component-score-row',
      name: 'Score row',
    });

    const inserted = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'instantiate_component',
          componentId: 'component-score-row',
          offset: { x: 100, y: 50 },
        },
      ],
    });
    const instance = inserted.summary.componentInstances[0]!;
    const instanceLayers = inserted.project.compositions[0]!.layers.filter((layer) =>
      Object.values(instance.layers).includes(layer.id),
    );
    expect(instanceLayers).toHaveLength(2);
    expect(new Set(instanceLayers.map((layer) => layer.groupId))).toEqual(
      new Set([instance.groupId]),
    );
    expect(instanceLayers.every((layer) => layer.name.startsWith('Score row — '))).toBe(true);
  });

  it('materializes brand-token links into portable element properties', () => {
    const session = new AuthoringSession(createProject(), 'design-token-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Brand panel' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const linked = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'upsert_design_token',
          id: 'design-token-primary',
          key: 'brand.primary',
          tokenType: 'color',
          value: '#cc1122',
        },
        {
          type: 'bind_design_token',
          layerId,
          tokenKey: 'brand.primary',
          targetProperty: 'fill',
        },
      ],
    });
    const linkedLayer = linked.project.compositions[0]!.layers[0]!;
    expect(linkedLayer.designTokenBindings).toEqual([
      { tokenId: 'design-token-primary', targetProperty: 'fill' },
    ]);
    expect(linkedLayer.element).toMatchObject({ type: 'rectangle', fill: '#cc1122' });

    const updated = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'upsert_design_token',
          tokenId: 'design-token-primary',
          key: 'brand.primary',
          tokenType: 'color',
          value: '#1144cc',
        },
      ],
    });
    expect(updated.project.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'rectangle',
      fill: '#1144cc',
    });

    expect(() =>
      session.apply({
        expectedRevision: 3,
        operations: [
          {
            type: 'upsert_design_token',
            id: 'design-token-primary',
            key: 'brand.secondary',
            tokenType: 'color',
            value: '#22aa66',
          },
        ],
      }),
    ).toThrow('Design-token ID already exists: design-token-primary');
    expect(session.revision).toBe(3);
  });

  it('materializes text stroke design tokens before independent animation is authored', () => {
    const session = new AuthoringSession(createProject(), 'text-stroke-token-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'text', name: 'Score' }],
    });
    const layerId = created.summary.generatedIds[0]!.id;
    const linked = session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'upsert_design_token',
          id: 'outline-colour',
          key: 'sports.outline',
          tokenType: 'color',
          value: '#101820',
        },
        {
          type: 'upsert_design_token',
          id: 'outline-width',
          key: 'sports.outlineWidth',
          tokenType: 'number',
          value: 3,
        },
        {
          type: 'bind_design_token',
          layerId,
          tokenId: 'outline-colour',
          targetProperty: 'strokeColor',
        },
        {
          type: 'bind_design_token',
          layerId,
          tokenId: 'outline-width',
          targetProperty: 'strokeWidth',
        },
      ],
    });
    const layer = linked.project.compositions[0]!.layers[0]!;
    expect(layer.element).toMatchObject({
      type: 'text',
      strokeColor: '#101820',
      strokeWidth: 3,
    });
    expect(layer.animationTracks.strokeWidth?.[0]?.value).toBe(3);
    expect(layer.designTokenBindings).toEqual(
      expect.arrayContaining([
        { tokenId: 'outline-colour', targetProperty: 'strokeColor' },
        { tokenId: 'outline-width', targetProperty: 'strokeWidth' },
      ]),
    );

    const updated = session.apply({
      expectedRevision: 2,
      operations: [
        {
          type: 'upsert_design_token',
          tokenId: 'outline-colour',
          key: 'sports.outline',
          tokenType: 'color',
          value: '#ffffff',
        },
        {
          type: 'upsert_design_token',
          tokenId: 'outline-width',
          key: 'sports.outlineWidth',
          tokenType: 'number',
          value: 5,
        },
      ],
    });
    const updatedLayer = updated.project.compositions[0]!.layers[0]!;
    expect(updatedLayer.element).toMatchObject({
      type: 'text',
      strokeColor: '#ffffff',
      strokeWidth: 5,
    });
    expect(updatedLayer.animationTracks.strokeWidth?.[0]?.value).toBe(5);
  });

  it('explicitly refreshes linked component instances while leaving normal layers portable', () => {
    const session = new AuthoringSession(createProject(), 'linked-component-session');
    const created = session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Source panel' }],
    });
    const sourceLayerId = created.summary.generatedIds[0]!.id;
    session.apply({
      expectedRevision: 1,
      operations: [
        {
          type: 'save_component',
          id: 'component-panel',
          layerIds: [sourceLayerId],
          name: 'Panel',
        },
      ],
    });
    const inserted = session.apply({
      expectedRevision: 2,
      operations: [{ type: 'instantiate_component', componentId: 'component-panel', linked: true }],
    });
    const firstInstance = inserted.summary.componentInstances[0]!;
    const firstLayerId = Object.values(firstInstance.layers)[0]!;
    expect(
      inserted.project.compositions[0]!.layers.find((layer) => layer.id === firstLayerId)!
        .componentLink,
    ).toMatchObject({ componentId: 'component-panel', instanceId: firstInstance.instanceId });

    session.apply({
      expectedRevision: 3,
      operations: [
        {
          type: 'update_element',
          layerId: sourceLayerId,
          patch: { fill: '#00aa66' },
        },
        {
          type: 'update_component_from_layers',
          componentId: 'component-panel',
          layerIds: [sourceLayerId],
        },
      ],
    });
    const refreshed = session.apply({
      expectedRevision: 4,
      operations: [
        {
          type: 'refresh_component_instances',
          componentId: 'component-panel',
          instanceIds: [firstInstance.instanceId],
        },
      ],
    });
    const refreshedInstance = refreshed.summary.componentInstances[0]!;
    const refreshedLayerId = Object.values(refreshedInstance.layers)[0]!;
    expect(refreshedLayerId).toBe(firstLayerId);
    expect(
      refreshed.project.compositions[0]!.layers.filter((layer) => layer.id === firstLayerId),
    ).toHaveLength(1);
    expect(
      refreshed.project.compositions[0]!.layers.find((layer) => layer.id === refreshedLayerId)!
        .element,
    ).toMatchObject({ type: 'rectangle', fill: '#00aa66' });
    expect(refreshedInstance.instanceId).toBe(firstInstance.instanceId);
  });

  it('records browser and agent changes and makes reset undoable', () => {
    const session = new AuthoringSession(createProject(), 'history-session');
    session.apply({
      expectedRevision: 0,
      operations: [{ type: 'add_layer', kind: 'rectangle', name: 'Agent panel' }],
    });
    const editorProject = session.snapshot().project;
    editorProject.compositions[0]!.layers[0]!.name = 'Human-renamed panel';
    session.replaceExternal(editorProject, 'UI rename');
    const reset = session.reset(createProject(), 2);

    expect(session.getChanges(0).map((change) => change.source)).toEqual([
      'agent',
      'editor',
      'agent',
    ]);
    expect(reset.summary.operationTypes).toEqual(['reset_project']);
    expect(session.snapshot().project.compositions[0]!.layers).toHaveLength(0);
    expect(session.undo(3).project.compositions[0]!.layers[0]!.name).toBe('Human-renamed panel');
  });
});
