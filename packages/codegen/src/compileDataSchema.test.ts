import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import {
  createComposition,
  createCustomActionDefinition,
  createFieldDefinition,
  createFieldDefinitionFromInput,
  createTickerLayer,
} from '@ograf-editor/scene-model';
import { compileCustomActions, compileDataSchema, publicDataForExport } from './compileDataSchema';

describe('compileDataSchema', () => {
  it('keeps only the undeclared native ticker row open in an unmigrated group', () => {
    const ticker = createTickerLayer();
    const feed = createFieldDefinition('array', { key: 'feed' });
    const group = createFieldDefinition('object', {
      key: 'news',
      properties: [feed, createFieldDefinition('array', { key: 'scores' })],
    });
    ticker.bindings = [{ fieldId: group.id, targetProperty: 'items', sourcePath: ['feed'] }];
    const composition = createComposition({ layers: [ticker], dataFields: [group] });
    const row = { id: 'logo', element: { type: 'image', src: 'images/logo.svg' } };
    const data = { news: { feed: [row], scores: [row] } };
    const schema = compileDataSchema(composition).properties.news!;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties!.feed!.items!.additionalProperties).toBe(true);
    expect(schema.properties!.scores!.items!.additionalProperties).toBe(false);
    expect(publicDataForExport(composition, data)).toEqual({ news: { feed: [row], scores: [{}] } });
    expect(feed.items!.additionalProperties).toBeUndefined();

    feed.items!.additionalProperties = false;
    expect(publicDataForExport(composition, data).news).toEqual({ feed: [{}], scores: [{}] });
    delete feed.items!.additionalProperties;
    feed.items!.properties = [createFieldDefinition('text', { key: 'id' })];
    expect(publicDataForExport(composition, data).news).toEqual({
      feed: [{ id: 'logo' }],
      scores: [{}],
    });
  });

  it('is an empty object schema when there are no fields', () => {
    expect(compileDataSchema(createComposition())).toEqual({
      type: 'object',
      properties: {},
      required: [],
    });
  });

  it('maps each field type to its JSON Schema type', () => {
    const composition = createComposition({
      dataFields: [
        createFieldDefinition('text', { key: 'a' }),
        createFieldDefinition('textarea', { key: 'b' }),
        createFieldDefinition('number', { key: 'c' }),
        createFieldDefinition('boolean', { key: 'd' }),
        createFieldDefinition('color', { key: 'e' }),
        createFieldDefinition('gradient', { key: 'f' }),
        createFieldDefinition('image-url', { key: 'g' }),
        createFieldDefinition('integer', { key: 'h' }),
        createFieldDefinition('duration-ms', { key: 'i' }),
        createFieldDefinition('percentage', { key: 'j' }),
        createFieldDefinition('file-path', { key: 'k' }),
        createFieldDefinition('select', { key: 'l' }),
        createFieldDefinition('select-multiple', { key: 'm' }),
        createFieldDefinition('object', { key: 'n' }),
        createFieldDefinition('array', { key: 'o' }),
      ],
    });
    const { properties } = compileDataSchema(composition);
    expect(Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, v.type]))).toEqual({
      a: 'string',
      b: 'string',
      c: 'number',
      d: 'boolean',
      e: 'string',
      f: 'object',
      g: 'string',
      h: 'integer',
      i: 'integer',
      j: 'number',
      k: 'string',
      l: 'string',
      m: 'array',
      n: 'object',
      o: 'array',
    });
    expect(properties.f!.properties?.stops?.minItems).toBe(2);
    expect(properties.f!.additionalProperties).toBe(false);
    expect(properties.f!.properties?.stops?.items?.additionalProperties).toBe(false);
    expect(properties.n!.additionalProperties).toBe(false);
    expect(properties.o!.items?.additionalProperties).toBe(false);
    expect(properties.o).not.toHaveProperty('additionalProperties');
    expect(Object.values(properties).every((property) => Boolean(property.gddType))).toBe(true);
  });

  it('emits recursive object properties and array item schemas', () => {
    const name = createFieldDefinition('text', {
      key: 'name',
      label: 'Name',
      required: true,
      constraints: { maxLength: 40 },
    });
    const score = createFieldDefinition('integer', { key: 'score', label: 'Score' });
    const item = createFieldDefinition('object', {
      key: 'item',
      label: 'Leaderboard item',
      properties: [name, score],
      defaultValue: { name: '', score: 0 },
    });
    const leaderboard = createFieldDefinition('array', {
      key: 'leaderboard',
      label: 'Leaderboard',
      items: item,
      constraints: { minItems: 1, maxItems: 12 },
      defaultValue: [{ name: 'Ada', score: 10 }],
    });
    const team = createFieldDefinition('object', {
      key: 'team',
      label: 'Team',
      properties: [createFieldDefinition('text', { key: 'city', required: true })],
      defaultValue: { city: 'Istanbul' },
    });

    const { properties } = compileDataSchema(
      createComposition({ dataFields: [leaderboard, team] }),
    );
    expect(properties.leaderboard).toMatchObject({
      type: 'array',
      gddType: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', maxLength: 40 },
          score: { type: 'integer' },
        },
        required: ['name'],
      },
    });
    expect(properties.team).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: { city: { type: 'string' } },
      required: ['city'],
    });
  });

  it('closes groups and rows independently while preserving editable properties and array limits', () => {
    const row = { name: 'Ada', score: 3, stats: { goals: 1 }, extra: { season: 2026 }, cost: 100 };
    const field = createFieldDefinitionFromInput({
      key: 'home',
      label: 'Home team',
      fieldType: 'object',
      defaultValue: { players: [row] },
      properties: [
        {
          key: 'players',
          label: 'Players',
          fieldType: 'array',
          required: true,
          constraints: { minItems: 1, maxItems: 2 },
          defaultValue: [row],
          items: {
            key: 'player',
            fieldType: 'object',
            defaultValue: row,
            properties: [
              { key: 'name', fieldType: 'text', required: true },
              { key: 'score', fieldType: 'integer' },
              {
                key: 'stats',
                fieldType: 'object',
                properties: [{ key: 'goals', fieldType: 'integer' }],
              },
              { key: 'extra', fieldType: 'object', additionalProperties: true },
              { key: 'cost', fieldType: 'integer', exposeToOgraf: false },
            ],
          },
        },
      ],
    });
    const composition = createComposition({ dataFields: [field] });
    const schema = compileDataSchema(composition);
    const group = schema.properties.home!;
    const items = group.properties!.players!.items!;
    expect(group.title).toBe('Home team');
    expect(group.required).toEqual(['players']);
    expect(items.required).toEqual(['name']);
    expect(items.properties?.extra?.additionalProperties).toBe(true);
    expect(items.properties?.stats?.additionalProperties).toBe(false);
    expect(JSON.stringify(group)).not.toContain('cost');
    const validate = new Ajv2020({ strict: false }).compile(schema);
    const player = {
      name: 'Ada',
      score: 4,
      stats: { goals: 2 },
      extra: { season: 2026, league: 'A' },
    };
    expect(validate({ home: group.default })).toBe(true);
    expect(validate({ home: { players: [player, { ...player, name: 'Bea' }] } })).toBe(true);
    expect(validate({ home: { players: [player], unlisted: true } })).toBe(false);
    expect(validate({ home: { players: [{ ...player, unlisted: true }] } })).toBe(false);
    expect(validate({ home: { players: [{ ...player, stats: { unlisted: true } }] } })).toBe(false);
    expect(validate({ home: { players: [] } })).toBe(false);
    expect(validate({ home: { players: [player, player, player] } })).toBe(false);
    expect(field.defaultValue).toEqual({ players: [row] });
  });

  it('filters undeclared public defaults only for fixed objects and always hides internal values', () => {
    const fixed = createFieldDefinition('object', {
      key: 'fixed',
      defaultValue: { name: 'A', privateValue: 1, other: 2 },
      properties: [
        createFieldDefinition('text', { key: 'name' }),
        createFieldDefinition('integer', { key: 'privateValue', exposeToOgraf: false }),
      ],
    });
    const dynamic = { ...fixed, key: 'dynamic', additionalProperties: true };
    const { properties } = compileDataSchema(createComposition({ dataFields: [fixed, dynamic] }));
    expect(properties.fixed?.default).toEqual({ name: 'A' });
    expect(properties.dynamic?.default).toEqual({ name: 'A', other: 2 });
    expect(fixed.defaultValue).toEqual({ name: 'A', privateValue: 1, other: 2 });
  });

  it('emits official GDD hints, options, descriptions, and constraints', () => {
    const composition = createComposition({
      dataFields: [
        createFieldDefinition('image-url', {
          key: 'logo',
          fileExtensions: ['png', 'svg'],
        }),
        createFieldDefinition('text', {
          key: 'title',
          description: 'Short on-air title',
          constraints: { minLength: 2, maxLength: 40, pattern: '^[A-Z]' },
        }),
        createFieldDefinition('select', {
          key: 'theme',
          options: [
            { value: 'news', label: 'News' },
            { value: 'sport', label: 'Sport' },
          ],
          defaultValue: 'news',
        }),
        createFieldDefinition('select-multiple', {
          key: 'regions',
          options: [
            { value: 'eu', label: 'Europe' },
            { value: 'na', label: 'North America' },
          ],
          defaultValue: ['eu'],
        }),
      ],
    });
    const { properties } = compileDataSchema(composition);
    expect(properties.logo).toMatchObject({
      gddType: 'file-path/image-path',
      gddOptions: { extensions: ['png', 'svg'] },
    });
    expect(properties.title).toMatchObject({
      gddType: 'single-line',
      description: 'Short on-air title',
      minLength: 2,
      maxLength: 40,
      pattern: '^[A-Z]',
    });
    expect(properties.theme).toMatchObject({
      gddType: 'select',
      enum: ['news', 'sport'],
      gddOptions: { labels: { news: 'News', sport: 'Sport' } },
    });
    expect(properties.regions).toMatchObject({
      type: 'array',
      gddType: 'select-multiple',
      items: { type: 'string', enum: ['eu', 'na'] },
      gddOptions: { labels: { eu: 'Europe', na: 'North America' } },
    });
  });

  it('keys properties by field key (not id) and carries label + default', () => {
    const composition = createComposition({
      dataFields: [
        createFieldDefinition('text', { key: 'headline', label: 'Headline', defaultValue: 'Hi' }),
      ],
    });
    const { properties } = compileDataSchema(composition);
    expect(properties.headline).toEqual({
      type: 'string',
      title: 'Headline',
      default: 'Hi',
      gddType: 'single-line',
    });
  });

  it('lists only required fields in required[]', () => {
    const composition = createComposition({
      dataFields: [
        createFieldDefinition('text', { key: 'must', required: true }),
        createFieldDefinition('text', { key: 'optional', required: false }),
      ],
    });
    expect(compileDataSchema(composition).required).toEqual(['must']);
  });
});

describe('compileCustomActions', () => {
  it('exposes the public actionId as id', () => {
    const composition = createComposition({
      customActions: [createCustomActionDefinition({ actionId: 'pulse', name: 'Pulse' })],
    });
    expect(compileCustomActions(composition)).toEqual([{ id: 'pulse', name: 'Pulse' }]);
  });

  it('omits an empty description rather than emitting an empty string', () => {
    const composition = createComposition({
      customActions: [
        createCustomActionDefinition({ actionId: 'a', name: 'A', description: '' }),
        createCustomActionDefinition({ actionId: 'b', name: 'B', description: 'Does a thing' }),
      ],
    });
    const [a, b] = compileCustomActions(composition);
    expect(a).not.toHaveProperty('description');
    expect(b!.description).toBe('Does a thing');
  });
});
