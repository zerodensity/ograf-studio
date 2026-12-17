import { describe, expect, it } from 'vitest';
import {
  buildEmbeddedImageNameSources,
  createAsset,
  createFieldDefinition,
  createImageLayer,
  createRectangleLayer,
  createTextLayer,
  createLayerVisualRule,
  createDefaultTransform,
  type FieldValue,
} from '@ograf-editor/scene-model';
import {
  getImageLookupPreview,
  resolveDesignerElement,
  resolveDesignerEffects,
  resolveEffectiveElement,
  resolveEffectiveEffects,
  resolveDesignerTransform,
  bindableProperties,
  ruleProperties,
} from './dataBinding';
import { resolvePreviewFieldValue } from './previewFieldValue';

describe('image lookup preview', () => {
  const assets = [
    createAsset({ id: 'first', name: 'Macau.png', dataUri: 'data:image/png;base64,YQ==' }),
    createAsset({ id: 'second', name: 'Macau.png', dataUri: 'data:image/png;base64,Yg==' }),
    createAsset({ id: 'third', name: 'Munich.png', dataUri: 'data:image/png;base64,Yw==' }),
  ];

  it('offers names once, reflects the effective value, and resolves the first saved image', () => {
    const field = createFieldDefinition('image-url', { defaultValue: 'Munich.png' });
    const layer = createImageLayer();
    const binding = {
      fieldId: field.id,
      targetProperty: 'src',
      imageLookup: 'embedded-name',
    } as const;
    layer.bindings = [binding];
    const picker = getImageLookupPreview(field, binding, undefined, assets);

    expect(picker.names).toEqual(['Macau.png', 'Munich.png']);
    expect(picker.selectedName).toBe('Munich.png');
    expect(picker.previewValueForName('Missing.png')).toBeUndefined();
    const preview = picker.previewValueForName('Macau.png')!;
    expect(getImageLookupPreview(field, binding, preview, assets).selectedName).toBe('Macau.png');
    expect(resolveEffectiveElement(layer, { [field.id]: preview }, assets, [field])).toMatchObject({
      src: assets[0]!.dataUri,
    });
    expect(field.defaultValue).toBe('Munich.png');
  });

  it('honors the bound leaf constraints and any mapping that takes precedence over lookup', () => {
    const field = createFieldDefinition('select', {
      defaultValue: 'Macau.png',
      options: [
        { value: 'Macau.png', label: 'Macau' },
        { value: 'Munich.png', label: 'Munich' },
      ],
    });
    const binding = {
      fieldId: field.id,
      targetProperty: 'src',
      valueMap: { 'Macau.png': 'asset:second', 'Munich.png': 'asset:third' },
    };
    const picker = getImageLookupPreview(field, binding, 'Macau.png', assets);
    expect(picker.names).toEqual(['Munich.png']);
    expect(picker.selectedName).toBeUndefined();
    expect(picker.previewValueForName('Macau.png')).toBeUndefined();

    field.constraints = { pattern: '^Munich', maxLength: 9 };
    expect(getImageLookupPreview(field, binding, undefined, assets).names).toEqual([]);
    expect(
      getImageLookupPreview(createFieldDefinition('number'), binding, undefined, assets).names,
    ).toEqual([]);
  });

  it('adds a nested Test Data override while untouched siblings continue to use current defaults', () => {
    const field = createFieldDefinition('object', {
      defaultValue: { team: { logo: 'Munich.png', score: 1 }, title: 'Default' },
      properties: [
        createFieldDefinition('object', {
          key: 'team',
          properties: [
            createFieldDefinition('image-url', { key: 'logo' }),
            createFieldDefinition('number', { key: 'score' }),
          ],
        }),
        createFieldDefinition('text', { key: 'title' }),
      ],
    });
    const binding = { fieldId: field.id, targetProperty: 'src', sourcePath: ['team', 'logo'] };
    const existing = { title: 'Test title' };
    const picker = getImageLookupPreview(field, binding, existing, assets);
    expect(picker.selectedName).toBe('Munich.png');
    const preview = picker.previewValueForName('Macau.png');
    expect(preview).toEqual({ team: { logo: 'Macau.png' }, title: 'Test title' });
    expect(existing).toEqual({ title: 'Test title' });
    field.defaultValue = { team: { logo: 'Munich.png', score: 9 }, title: 'Default' };
    expect(resolvePreviewFieldValue(field, preview)).toEqual({
      team: { logo: 'Macau.png', score: 9 },
      title: 'Test title',
    });
  });

  it('patches the first array item without filling untouched slots or extending Test Data', () => {
    const field = createFieldDefinition('array', {
      defaultValue: [
        { logo: 'Munich.png', score: 1 },
        { logo: 'Munich.png', score: 2 },
        { logo: 'Munich.png', score: 3 },
      ],
      items: createFieldDefinition('object', {
        properties: [
          createFieldDefinition('image-url', { key: 'logo' }),
          createFieldDefinition('number', { key: 'score' }),
        ],
      }),
    });
    const binding = { fieldId: field.id, targetProperty: 'src', sourcePath: ['logo'] };
    const fromDefaults = getImageLookupPreview(field, binding, undefined, assets);
    expect(fromDefaults.selectedName).toBe('Munich.png');
    const defaultPreview = fromDefaults.previewValueForName('Macau.png');
    if (!Array.isArray(defaultPreview)) throw new Error('Expected an array preview.');
    expect(defaultPreview).toHaveLength(3);
    expect(Object.hasOwn(defaultPreview, 1)).toBe(false);
    expect(resolvePreviewFieldValue(field, defaultPreview)).toEqual([
      { logo: 'Macau.png', score: 1 },
      { logo: 'Munich.png', score: 2 },
      { logo: 'Munich.png', score: 3 },
    ]);

    const testItems: FieldValue[] = [{ score: 5 }, { logo: 'Macau.png', score: 7 }];
    const fromTests = getImageLookupPreview(field, binding, testItems, assets);
    const override = fromTests.previewValueForName('Macau.png');
    expect(resolvePreviewFieldValue(field, override)).toEqual([
      { logo: 'Macau.png', score: 5 },
      { logo: 'Macau.png', score: 7 },
    ]);
    expect(testItems[0]).toEqual({ score: 5 });
    expect(getImageLookupPreview(field, binding, [], assets).names).toEqual([]);
  });
});

describe('designer binding values', () => {
  it('previews native geometry from nested field defaults and test values, preserving alpha fades', () => {
    const layer = createRectangleLayer();
    const field = createFieldDefinition('object', {
      key: 'actor',
      defaultValue: { x: 120, alpha: 0.5 },
    });
    layer.bindings = [
      { fieldId: field.id, targetProperty: 'layer.x', sourcePath: ['x'] },
      { fieldId: field.id, targetProperty: 'layer.opacity', sourcePath: ['alpha'] },
    ];
    const pose = createDefaultTransform({ x: 10, opacity: 0.4 });
    expect(resolveDesignerTransform(layer, pose, {}, [field])).toMatchObject({
      x: 120,
      opacity: 0.2,
    });
    expect(
      resolveDesignerTransform(layer, pose, { [field.id]: { x: 300, alpha: 0 } }, [field]),
    ).toMatchObject({ x: 300, opacity: 0 });
    expect(pose.x).toBe(10);
    const targets = bindableProperties(layer.element).map((property) => property.value);
    expect(targets).toEqual(
      expect.arrayContaining([
        'layer.x',
        'layer.y',
        'layer.width',
        'layer.height',
        'layer.rotation',
        'layer.opacity',
      ]),
    );
    expect(
      ruleProperties(layer.element)
        .find((group) => group.label === 'Content')!
        .options.some((property) => property.value.startsWith('layer.')),
    ).toBe(false);
  });
  it('shows editable bound values while runtime visual rules keep their own output', () => {
    const layer = createRectangleLayer();
    const fill = createFieldDefinition('color', { defaultValue: '#00ff00' });
    const shadow = createFieldDefinition('color', { defaultValue: '#0000ff' });
    const fields = [fill, shadow];
    layer.bindings = [
      { fieldId: fill.id, targetProperty: 'fill' },
      { fieldId: shadow.id, targetProperty: 'dropShadowColor' },
    ];
    layer.visualRules = [
      createLayerVisualRule({
        fieldId: fill.id,
        operator: 'equals',
        value: '#00ff00',
        actions: [
          { type: 'property', targetProperty: 'fill', value: '#ff0000' },
          { type: 'property', targetProperty: 'dropShadowColor', value: '#ff0000' },
        ],
      }),
    ];
    expect(resolveDesignerElement(layer, {}, fields)).toMatchObject({ fill: '#00ff00' });
    expect(resolveDesignerEffects(layer, layer.effects, {}, fields)).toMatchObject({
      dropShadowColor: '#0000ff',
    });
    expect(resolveEffectiveElement(layer, {}, [], fields)).toMatchObject({ fill: '#ff0000' });
    expect(resolveEffectiveEffects(layer, layer.effects, {}, fields)).toMatchObject({
      dropShadowColor: '#ff0000',
    });
  });
});

describe('resolveEffectiveElement', () => {
  it('looks up exact embedded names in asset order and preserves explicit mappings', () => {
    const assets = [
      createAsset({
        id: 'other-kind',
        name: 'Home.png',
        kind: 'source',
        dataUri: 'data:application/octet-stream;base64,YQ==',
      }),
      createAsset({
        id: 'home',
        name: 'Home logo',
        originalFileName: 'Home.png',
        dataUri: 'data:image/png;base64,Yg==',
      }),
      createAsset({ id: 'later', name: 'Home.png', dataUri: 'data:image/png;base64,Yw==' }),
      createAsset({ id: 'prototype', name: '__proto__', dataUri: 'data:image/png;base64,ZA==' }),
    ];
    const layer = createImageLayer();
    if (layer.element.type !== 'image') throw new Error('Expected image layer.');
    layer.element.src = '/fallback.png';
    const field = createFieldDefinition('image-url', { defaultValue: 'Home.png' });
    const sources = buildEmbeddedImageNameSources(assets);
    expect(sources['Home.png']).toBe('asset:home');
    expect(sources['Home logo']).toBe('asset:home');
    expect(Object.hasOwn(sources, '__proto__')).toBe(true);
    expect(sources['__proto__']).toBe('asset:prototype');

    layer.bindings = [{ fieldId: field.id, targetProperty: 'src', imageLookup: 'embedded-name' }];
    expect(resolveEffectiveElement(layer, {}, assets, [field])).toMatchObject({
      src: assets[1]!.dataUri,
    });
    expect(
      resolveEffectiveElement(layer, { [field.id]: 'home.png' }, assets, [field]),
    ).toMatchObject({ src: '/fallback.png' });
    expect(
      resolveEffectiveElement(layer, { [field.id]: 'https://example.test/explicit.png' }, assets, [
        field,
      ]),
    ).toMatchObject({ src: 'https://example.test/explicit.png' });
    layer.bindings[0]!.valueMap = { 'Home.png': 'asset:later' };
    expect(resolveEffectiveElement(layer, {}, assets, [field])).toMatchObject({
      src: assets[2]!.dataUri,
    });
  });

  it('evaluates Rules against raw field names and applies opted-in image assignments', () => {
    const assets = [
      createAsset({ id: 'home', name: 'Home.png', dataUri: 'data:image/png;base64,YQ==' }),
      createAsset({ id: 'away', name: 'Away.png', dataUri: 'data:image/png;base64,Yg==' }),
    ];
    const layer = createImageLayer();
    const field = createFieldDefinition('image-url', { defaultValue: 'Home.png' });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'src', imageLookup: 'embedded-name' }];
    layer.visualRules = [
      createLayerVisualRule({
        fieldId: field.id,
        operator: 'equals',
        value: 'Home.png',
        actions: [
          {
            type: 'property',
            targetProperty: 'src',
            value: 'Away.png',
            imageLookup: 'embedded-name',
          },
        ],
      }),
    ];
    expect(resolveEffectiveElement(layer, {}, assets, [field])).toMatchObject({
      src: assets[1]!.dataUri,
    });
    const action = layer.visualRules[0]!.actions[0]!;
    if (action.type !== 'property') throw new Error('Expected property rule.');
    action.value = 'Missing.png';
    expect(resolveEffectiveElement(layer, {}, assets, [field])).toMatchObject({
      src: assets[0]!.dataUri,
    });
    delete action.imageLookup;
    expect(resolveEffectiveElement(layer, {}, assets, [field])).toMatchObject({
      src: 'Missing.png',
    });
  });

  it('uses the declared field default when no explicit test value exists', () => {
    const layer = createRectangleLayer();
    const field = createFieldDefinition('color', {
      defaultValue: '#ff0000',
    });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'fill' }];
    if (layer.element.type !== 'rectangle') throw new Error('Expected rectangle layer.');
    layer.element.fill = '#0000ff';

    expect(resolveEffectiveElement(layer, {}, [], [field])).toMatchObject({ fill: '#ff0000' });
    expect(resolveEffectiveElement(layer, { [field.id]: '#00ff00' }, [], [field])).toMatchObject({
      fill: '#00ff00',
    });
  });

  it('applies multiple independent bindings to one layer in order', () => {
    const layer = createTextLayer();
    const content = createFieldDefinition('text', { defaultValue: 'Studio headline' });
    const color = createFieldDefinition('color', { defaultValue: '#ff3366' });
    layer.bindings = [
      { fieldId: content.id, targetProperty: 'content' },
      { fieldId: color.id, targetProperty: 'color' },
    ];

    expect(resolveEffectiveElement(layer, {}, [], [content, color])).toMatchObject({
      content: 'Studio headline',
      color: '#ff3366',
    });
  });

  it('maps one select field to multiple typography properties', () => {
    const layer = createTextLayer();
    const typography = createFieldDefinition('select', {
      defaultValue: 'latin',
      options: [
        { value: 'latin', label: 'Latin' },
        { value: 'arabic', label: 'Arabic' },
      ],
    });
    layer.bindings = [
      {
        fieldId: typography.id,
        targetProperty: 'fontFamily',
        valueMap: { latin: 'Arial', arabic: 'Noto Sans Arabic' },
      },
      {
        fieldId: typography.id,
        targetProperty: 'fontSize',
        valueMap: { latin: '64', arabic: '72' },
      },
      {
        fieldId: typography.id,
        targetProperty: 'lineHeight',
        valueMap: { latin: '1.1', arabic: '1.3' },
      },
    ];

    expect(resolveEffectiveElement(layer, {}, [], [typography])).toMatchObject({
      fontFamily: 'Arial',
      fontSize: 64,
      lineHeight: 1.1,
    });
    expect(
      resolveEffectiveElement(layer, { [typography.id]: 'arabic' }, [], [typography]),
    ).toMatchObject({
      fontFamily: 'Noto Sans Arabic',
      fontSize: 72,
      lineHeight: 1.3,
    });
  });

  it('previews the first runtime collection item through a nested source path', () => {
    const layer = createTextLayer();
    const field = createFieldDefinition('array', {
      items: createFieldDefinition('object', {
        key: 'item',
        properties: [createFieldDefinition('text', { key: 'name' })],
        defaultValue: { name: '' },
      }),
      defaultValue: [{ name: 'Ada' }, { name: 'Lin' }],
    });
    layer.bindings = [{ fieldId: field.id, targetProperty: 'content', sourcePath: ['name'] }];
    expect(resolveEffectiveElement(layer, {}, [], [field])).toMatchObject({ content: 'Ada' });
    expect(
      resolveEffectiveElement(layer, { [field.id]: [{ name: 'Grace' }] }, [], [field]),
    ).toMatchObject({ content: 'Grace' });
  });
});
