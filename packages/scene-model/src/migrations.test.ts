import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createFieldDefinition,
  createKeyframe,
  createLayerKeyframe,
  createLayerPropertyKeyframe,
  createLayerOfKind,
  createProject,
  createTransition,
} from './factory';
import { migrateProject } from './migrations';
import { createLayerVisualRule } from './visualRules';
import { createShaderPaint } from './shader';
import { getShaderAnimatableProperties } from './shaderAnimation';
import type { LayerTransform, Project } from './types';

describe('migrateProject', () => {
  it('keeps old unstructured records open without overriding fixed or structured items', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const ticker = createLayerOfKind('ticker');
    const feed = createFieldDefinition('array', { key: 'feed', defaultValue: [] });
    ticker.bindings = [{ fieldId: feed.id, targetProperty: 'items' }];
    const records = createFieldDefinition('array', {
      key: 'records',
      defaultValue: [{}, { id: 1, other: 'extra' }],
    });
    const explicit = createFieldDefinition('object', {
      key: 'explicit',
      additionalProperties: false,
      defaultValue: { old: 1 },
    });
    const group = createFieldDefinition('object', {
      key: 'group',
      properties: [createFieldDefinition('text', { key: 'name' })],
      defaultValue: { name: 'A' },
    });
    composition.layers = [ticker];
    composition.dataFields = [
      feed,
      records,
      explicit,
      group,
      createFieldDefinition('array', { key: 'newList' }),
    ];
    const migrated = migrateProject(project).compositions[0]!.dataFields;
    expect(migrated.map((f) => f.items?.additionalProperties ?? f.additionalProperties)).toEqual([
      true,
      true,
      false,
      undefined,
      undefined,
    ]);
    expect(records.items?.additionalProperties).toBeUndefined();
    expect(migrated[1]!.defaultValue).toEqual(records.defaultValue);
  });

  it('preserves fractional independent base and summary poses without changing authored property keys', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    const transform: LayerTransform = {
      x: 152.47,
      y: -37.125,
      width: 400.25,
      height: 120.75,
      rotation: 12.345,
      opacity: 0.75,
      transformOriginX: 0.5,
      transformOriginY: 0.5,
    };
    layer.animationTrackMode = 'independent';
    layer.keyframes = [
      createLayerKeyframe(0, transform),
      createLayerKeyframe(7, { ...transform, rotation: 4.6 }),
    ];
    layer.animationTracks.rotation = [
      createLayerPropertyKeyframe(0, 1.1),
      createLayerPropertyKeyframe(7, 4.6),
    ];
    project.compositions[0]!.layers = [layer];
    const source = JSON.parse(JSON.stringify(project));
    const migrated = migrateProject(source).compositions[0]!.layers[0]!;
    expect(migrated.keyframes).toEqual(layer.keyframes);
    expect(migrated.animationTracks).toEqual(layer.animationTracks);
    expect(migrated.keyframes[0]!.transform).not.toBe(layer.keyframes[0]!.transform);
    expect(project).toEqual(source);
  });

  it('round-trips keyboard rules on layers and component sources without changing older rules', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    layer.visualRules = [
      createLayerVisualRule({
        trigger: 'key-down',
        keyboard: { key: 'A', ctrl: true, repeat: true },
        delayFrames: 4,
      }),
      createLayerVisualRule({ trigger: 'key-up', keyboard: { key: 'Spacebar' } }),
      createLayerVisualRule({ trigger: 'click' }),
    ];
    project.compositions[0]!.layers = [layer];
    project.compositions[0]!.components = [
      {
        id: 'component',
        name: 'Keyboard controls',
        layers: [structuredClone(layer)],
        dataFields: [],
      },
    ];
    const migrated = migrateProject(JSON.parse(JSON.stringify(project)));
    expect(migrated.compositions[0]!.layers[0]!.visualRules).toEqual(layer.visualRules);
    expect(migrated.compositions[0]!.components[0]!.layers[0]!.visualRules).toEqual(
      layer.visualRules,
    );
    expect(layer.visualRules[0]!.keyboard?.key).toBe('a');
    expect(layer.visualRules[1]!.keyboard?.key).toBe(' ');
    expect(layer.visualRules[2]!.keyboard).toBeUndefined();
  });
  it('never materializes unkeyed shader tracks during reload and preserves explicitly authored constant keys', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    if (layer.element.type !== 'text') throw new Error('Expected text.');
    layer.element.fill = createShaderPaint();
    layer.element.strokePaint = createShaderPaint();
    layer.keyframes = [
      createLayerKeyframe(0, {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        rotation: 0,
        opacity: 1,
        transformOriginX: 0.5,
        transformOriginY: 0.5,
      }),
    ];
    layer.animationTracks.x = [createLayerPropertyKeyframe(0, 0)];
    project.compositions[0]!.layers = [layer];
    for (const property of getShaderAnimatableProperties(layer.element))
      layer.animationTracks[property] = [];
    const explicit = createLayerPropertyKeyframe(0, 8);
    layer.animationTracks['strokePaint.parameters.waveFrequency'] = [explicit];
    project.compositions[0]!.components = [
      { id: 'component', name: 'Saved shader', layers: [structuredClone(layer)], dataFields: [] },
    ];
    const before = JSON.stringify(project);
    const migrated = migrateProject(project);
    for (const restored of [
      migrated.compositions[0]!.layers[0]!,
      migrated.compositions[0]!.components[0]!.layers[0]!,
    ]) {
      const shaderTracks = Object.keys(restored.animationTracks).filter((property) =>
        property.includes('.parameters.'),
      );
      expect(shaderTracks).toEqual(['strokePaint.parameters.waveFrequency']);
      expect(restored.animationTracks['strokePaint.parameters.waveFrequency']).toEqual([explicit]);
    }
    expect(JSON.stringify(project)).toBe(before);
  });
  it('preserves a still presentation image while upgrading its layout fields', () => {
    const project = createProject();
    project.documentVersion = 24;
    project.compositions[0]!.layout.presentationBackground = 'still-image';
    project.compositions[0]!.layout.presentationBackgroundImageSource =
      'data:image/png;base64,cHJlc2VudGF0aW9u';
    project.compositions[0]!.layout.presentationBackgroundImageName = 'studio-background.png';

    const migrated = migrateProject(project);

    expect(migrated.documentVersion).toBe(37);
    expect(migrated.compositions[0]!.layout).toMatchObject({
      presentationBackground: 'still-image',
      presentationBackgroundImageSource: 'data:image/png;base64,cHJlc2VudGF0aW9u',
      presentationBackgroundImageName: 'studio-background.png',
    });
  });

  it('expands a legacy uniform rectangle radius into independent corners', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    if (layer.element.type !== 'rectangle') throw new Error('Expected a rectangle layer.');
    (layer.element as unknown as { borderRadius: number }).borderRadius = 14;
    project.compositions[0]!.layers.push(layer);
    project.documentVersion = 23;

    const migrated = migrateProject(project);

    expect(migrated.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'rectangle',
      borderRadius: { topLeft: 14, topRight: 14, bottomRight: 14, bottomLeft: 14 },
    });
    expect(migrated.documentVersion).toBe(37);
  });

  it('upgrades legacy intro/outro documents into start/step/end without mutating the source', () => {
    const intro = { id: 'legacy-intro', name: 'On air' };
    const outro = { id: 'legacy-outro', name: 'Outro', isOutro: true };
    const layer = createLayerOfKind('rectangle');
    const poses: Record<string, LayerTransform> = {};
    poses[intro.id] = {
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      rotation: 0,
      opacity: 1,
      transformOriginX: 0.5,
      transformOriginY: 0.5,
    };
    poses[outro.id] = { ...poses[intro.id]!, opacity: 0 };
    const legacy = createProject({
      compositions: [
        {
          ...createComposition(),
          keyframes: [intro, outro] as never,
          transitions: [createTransition(intro.id, outro.id)],
          layers: [{ ...layer, keyframes: undefined, poses } as never],
        },
      ],
    }) as Project & { documentVersion?: number };
    delete (legacy as { documentVersion?: number }).documentVersion;

    const migrated = migrateProject(legacy);
    const composition = migrated.compositions[0]!;
    expect(composition.keyframes.map((keyframe) => keyframe.role)).toEqual([
      'start',
      'step',
      'end',
    ]);
    expect(composition.keyframes[1]!.id).toBe(intro.id);
    expect(composition.keyframes[2]!.id).toBe(outro.id);
    expect(composition.layers[0]!.keyframes.map((keyframe) => keyframe.frame)).toEqual([0, 12, 24]);
    expect(composition.layers[0]!.keyframes[0]!.transform.opacity).toBe(0);
    expect(legacy.compositions[0]!.keyframes).toHaveLength(2);
  });

  it('normalizes duplicate or misplaced boundaries to a single ordered pair', () => {
    const end = createKeyframe({ role: 'end' });
    const extraEnd = createKeyframe({ role: 'end' });
    const start = createKeyframe({ role: 'start' });
    const migrated = migrateProject(
      createProject({ compositions: [createComposition({ keyframes: [end, extraEnd, start] })] }),
    );
    expect(migrated.compositions[0]!.keyframes.map((keyframe) => keyframe.role)).toEqual([
      'start',
      'step',
      'end',
    ]);
  });

  it('normalizes fractional authored pixel geometry without mutating the source', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const layer = createLayerOfKind('rectangle');
    const keyframe = createLayerKeyframe(
      0,
      layer.keyframes[0]?.transform ?? {
        x: 100,
        y: 100,
        width: 400,
        height: 120,
        rotation: 0,
        opacity: 1,
        transformOriginX: 0.5,
        transformOriginY: 0.5,
      },
    );
    keyframe.transform.x = 119.596;
    keyframe.transform.width = 400.49;
    keyframe.transform.rotation = 12.345;
    layer.keyframes = [keyframe];
    composition.layers = [layer];

    const migrated = migrateProject(project);
    expect(migrated.compositions[0]!.layers[0]!.keyframes[0]!.transform).toMatchObject({
      x: 120,
      width: 400,
      rotation: 12.345,
    });
    expect(project.compositions[0]!.layers[0]!.keyframes[0]!.transform.x).toBe(119.596);
  });

  it('backfills typography sizing and layer effects for older documents', () => {
    const project = createProject();
    const textLayer = createLayerOfKind('text');
    const legacyText = textLayer.element as typeof textLayer.element & { autoFit?: string };
    delete legacyText.autoFit;
    delete (textLayer as Omit<typeof textLayer, 'effects'> & { effects?: unknown }).effects;
    delete (textLayer as Omit<typeof textLayer, 'semantics'> & { semantics?: unknown }).semantics;
    delete (project.compositions[0]!.layout as Partial<(typeof project.compositions)[0]['layout']>)
      .dimOutsideCanvas;
    delete (project.compositions[0]!.layout as Partial<(typeof project.compositions)[0]['layout']>)
      .showCenterMarker;
    delete (project.compositions[0]!.layout as Partial<(typeof project.compositions)[0]['layout']>)
      .presentationBackground;
    delete (project.compositions[0]!.layout as Partial<(typeof project.compositions)[0]['layout']>)
      .presentationBackgroundImageSource;
    delete (project.compositions[0]!.layout as Partial<(typeof project.compositions)[0]['layout']>)
      .presentationBackgroundImageName;
    project.compositions[0]!.layers = [textLayer];
    project.documentVersion = 3;

    const migrated = migrateProject(project);
    const layer = migrated.compositions[0]!.layers[0]!;
    expect(layer.element.type === 'text' && layer.element.autoFit).toBe('auto-size');
    expect(layer.effects).toMatchObject({ blur: 0, dropShadowEnabled: false });
    expect(layer.semantics).toEqual({ role: 'none', tags: [], description: '' });
    expect(layer.designTokenBindings).toEqual([]);
    expect(layer.componentLink).toBeNull();
    expect(migrated.compositions[0]!.designSystem).toEqual({
      name: 'Brand Kit',
      tokens: [],
    });
    expect(layer.animationTracks.x?.length).toBeGreaterThan(0);
    expect(layer.animationTracks.blur?.[0]?.value).toBe(0);
    expect(migrated.documentVersion).toBe(37);
    expect(layer.loop).toBeNull();
    expect(migrated.compositions[0]!.layers.every((layer) => layer.clipChildren === false)).toBe(
      true,
    );
    expect(layer).toMatchObject({
      isLocked: false,
      groupId: null,
      parentId: null,
      constraints: { horizontal: 'left', vertical: 'top' },
    });
    expect(migrated.compositions[0]!.layout).toMatchObject({
      showRulers: true,
      showCenterMarker: false,
      dimOutsideCanvas: false,
      presentationBackground: 'none',
      presentationBackgroundImageSource: '',
      presentationBackgroundImageName: '',
      snappingEnabled: true,
      boundsMode: 'allow',
      overflowPreview: 'visible',
      guides: [],
      timelineFolders: [],
    });
  });

  it('preserves the fit-to-width text sizing mode at the project boundary', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    if (layer.element.type !== 'text') throw new Error('Expected a text layer.');
    layer.element.autoFit = 'fit-to-width';
    project.compositions[0]!.layers = [layer];

    const migrated = migrateProject(project);

    expect(migrated.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'text',
      autoFit: 'fit-to-width',
    });
  });

  it('preserves the squeeze text sizing mode at the project boundary', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    if (layer.element.type !== 'text') throw new Error('Expected a text layer.');
    layer.element.autoFit = 'squeeze';
    project.compositions[0]!.layers = [layer];

    const migrated = migrateProject(project);

    expect(migrated.compositions[0]!.layers[0]!.element).toMatchObject({
      type: 'text',
      autoFit: 'squeeze',
    });
  });

  it('migrates the legacy singular layer binding into the ordered binding list', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    const legacyLayer = layer as unknown as {
      binding: { fieldId: string; targetProperty: string };
      bindings?: unknown;
    };
    delete legacyLayer.bindings;
    legacyLayer.binding = { fieldId: 'headline-field', targetProperty: 'content' };
    project.compositions[0]!.layers = [layer];
    project.documentVersion = 10;

    const migrated = migrateProject(project);

    expect(migrated.compositions[0]!.layers[0]!.bindings).toEqual([
      { fieldId: 'headline-field', targetProperty: 'content', sourcePath: [] },
    ]);
    expect(migrated.documentVersion).toBe(37);
  });

  it('backfills document-v13 typography without changing the authored font size', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    if (layer.element.type !== 'text') throw new Error('Expected a text layer.');
    layer.element.fontSize = 40;
    const legacyText = layer.element as unknown as Record<string, unknown>;
    for (const key of [
      'lineHeight',
      'letterSpacing',
      'textTransform',
      'verticalAlign',
      'baselineShift',
      'minFontSize',
      'overflowPolicy',
    ]) {
      delete legacyText[key];
    }
    project.compositions[0]!.layers = [layer];
    project.documentVersion = 12;

    const migrated = migrateProject(project);
    const element = migrated.compositions[0]!.layers[0]!.element;

    expect(element).toMatchObject({
      type: 'text',
      fontSize: 40,
      lineHeight: 1.2,
      letterSpacing: 0,
      textTransform: 'none',
      verticalAlign: 'top',
      baselineShift: 0,
      minFontSize: 20,
      overflowPolicy: 'visible',
    });
    expect(migrated.documentVersion).toBe(37);
  });

  it('backfills timeline folders and removes stale or duplicate members', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    project.compositions[0]!.layers = [layer];
    delete (project.compositions[0]!.layout as { timelineFolders?: unknown }).timelineFolders;

    expect(migrateProject(project).compositions[0]!.layout.timelineFolders).toEqual([]);

    project.compositions[0]!.layout.timelineFolders = [
      {
        id: 'folder-1',
        name: 'Day 1',
        color: '#7c6cff',
        layerIds: [layer.id, layer.id, 'missing-layer'],
      },
    ];
    expect(migrateProject(project).compositions[0]!.layout.timelineFolders[0]!.layerIds).toEqual([
      layer.id,
    ]);
  });

  it('backfills document-v17 GDD field metadata without changing existing values', () => {
    const project = createProject();
    const field = createFieldDefinition('text', {
      key: 'headline',
      label: 'Headline',
      defaultValue: 'News',
    });
    const legacy = field as unknown as Record<string, unknown>;
    delete legacy.description;
    delete legacy.options;
    delete legacy.constraints;
    delete legacy.fileExtensions;
    project.compositions[0]!.dataFields = [field];
    project.documentVersion = 16;

    const migrated = migrateProject(project);
    expect(migrated.documentVersion).toBe(37);
    expect(migrated.compositions[0]!.dataFields[0]).toMatchObject({
      key: 'headline',
      defaultValue: 'News',
      description: '',
      options: [],
      constraints: {},
      fileExtensions: [],
    });
  });

  it('backfills document-v18 normal blend mode', () => {
    const project = createProject();
    const layer = createLayerOfKind('rectangle');
    delete (layer as Partial<typeof layer>).blendMode;
    project.compositions[0]!.layers = [layer];
    project.documentVersion = 17;

    const migrated = migrateProject(project);
    expect(migrated.documentVersion).toBe(37);
    expect(migrated.compositions[0]!.layers[0]!.blendMode).toBe('normal');
  });

  it('backfills document-v19 recursive field nodes, binding paths, and collections', () => {
    const project = createProject();
    const field = createFieldDefinition('text', { key: 'headline' });
    const layer = createLayerOfKind('text');
    layer.bindings = [{ fieldId: field.id, targetProperty: 'content' }];
    delete (field as Partial<typeof field>).properties;
    delete (field as Partial<typeof field>).items;
    delete (project.compositions[0] as Partial<(typeof project.compositions)[0]>)
      .runtimeCollections;
    project.compositions[0]!.layers = [layer];
    project.compositions[0]!.dataFields = [field];
    project.documentVersion = 18;

    const migrated = migrateProject(project);
    expect(migrated.documentVersion).toBe(37);
    expect(migrated.compositions[0]!.dataFields[0]).toMatchObject({
      properties: [],
      items: null,
    });
    expect(migrated.compositions[0]!.layers[0]!.bindings[0]!.sourcePath).toEqual([]);
    expect(migrated.compositions[0]!.runtimeCollections).toEqual([]);
  });

  it('backfills document-v20 text stroke on layers and reusable component snapshots', () => {
    const project = createProject();
    const layer = createLayerOfKind('text');
    const componentLayer = createLayerOfKind('text');
    const preservedLayer = createLayerOfKind('text');
    if (preservedLayer.element.type !== 'text') throw new Error('Expected text layer.');
    preservedLayer.element.strokeColor = '#112233';
    preservedLayer.element.strokeWidth = 4;
    for (const candidate of [layer, componentLayer]) {
      const legacyText = candidate.element as unknown as Record<string, unknown>;
      delete legacyText.strokeColor;
      delete legacyText.strokeWidth;
      delete candidate.animationTracks.strokeWidth;
    }
    project.compositions[0]!.layers = [layer, preservedLayer];
    project.compositions[0]!.components = [
      {
        id: 'component-legacy-text',
        name: 'Legacy text',
        layers: [componentLayer],
        dataFields: [],
      },
    ];
    project.documentVersion = 19;

    const migrated = migrateProject(project);
    const migratedLayer = migrated.compositions[0]!.layers[0]!;
    const migratedComponentLayer = migrated.compositions[0]!.components[0]!.layers[0]!;

    expect(migrated.documentVersion).toBe(37);
    expect(migratedLayer.element).toMatchObject({
      type: 'text',
      strokeColor: 'transparent',
      strokeWidth: 0,
    });
    expect(migratedLayer.animationTracks.strokeWidth?.[0]?.value).toBe(0);
    expect(migrated.compositions[0]!.layers[1]!.element).toMatchObject({
      type: 'text',
      strokeColor: '#112233',
      strokeWidth: 4,
    });
    expect(migratedComponentLayer.element).toMatchObject({
      type: 'text',
      strokeColor: 'transparent',
      strokeWidth: 0,
    });
    expect(migratedComponentLayer.animationTracks.strokeWidth?.[0]?.value).toBe(0);
    expect((layer.element as unknown as Record<string, unknown>).strokeWidth).toBeUndefined();
  });
});
