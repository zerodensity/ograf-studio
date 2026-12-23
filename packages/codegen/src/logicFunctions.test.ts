import { describe, expect, it } from 'vitest';
import {
  createAsset,
  createCustomActionDefinition,
  createFieldDefinition,
  createMediaCue,
  createProject,
  type LogicFunctionDefinition,
  type TransitionLogicDefinition,
} from '@ograf-editor/scene-model';
import { compileDescriptor } from './compileDescriptor';
import { buildExportArtifactsWithRuntime } from './buildExportArtifacts';
import {
  buildCoordinatedExportArtifactsWithRuntime,
  type CoordinatedExportInput,
} from './buildCoordinatedExportArtifacts';
import { getExportProfile } from './exportProfiles';

function fixture() {
  const project = createProject({ supportsNonRealTime: false });
  const composition = project.compositions[0]!;
  composition.dataFields = [
    createFieldDefinition('number', { id: 'score-source', key: 'gameScore', exposeToOgraf: false }),
  ];
  composition.customActions = [
    createCustomActionDefinition({ actionId: 'increment' }),
    createCustomActionDefinition({ actionId: 'done' }),
  ];
  composition.assets = [
    createAsset({
      id: 'music-source',
      name: 'Music.wav',
      kind: 'audio',
      mimeType: 'audio/wav',
      dataUri: 'data:audio/wav;base64,AQID',
      durationMs: 1000,
    }),
  ];
  composition.mediaCues = [
    createMediaCue({
      id: 'music',
      activeSourceId: 'audio',
      sources: [
        { id: 'audio', name: 'Music', kind: 'clip', mediaType: 'audio', src: 'asset:music-source' },
      ],
    }),
  ];
  const definition: LogicFunctionDefinition = {
    type: 'javascript',
    version: 1,
    id: 'counter',
    name: 'Counter',
    enabled: true,
    pointer: true,
    source: '({data,state})=>({data:{score:data.score+1},state})',
    inputs: { score: 'score-source' },
    outputs: { score: 'score-source' },
    actions: ['increment'],
    emits: { finished: 'done' },
    media: { music: 'music' },
    initialState: { count: 0 },
    timeoutMs: 250,
  };
  composition.functions = [definition];
  return { project, composition, definition };
}
describe('portable function compilation', () => {
  it('resolves only mapped field IDs and keeps source/private defaults unchanged', () => {
    const { composition, definition } = fixture();
    const before = JSON.stringify(composition);
    const descriptor = compileDescriptor(composition);
    expect(descriptor.functions).toEqual([
      { ...definition, inputs: { score: 'gameScore' }, outputs: { score: 'gameScore' } },
    ]);
    expect(descriptor.functions![0]!.pointer).toBe(true);
    expect(descriptor.functions![0]!.initialState).not.toBe(definition.initialState);
    expect(descriptor.dataDefaults).toHaveProperty('gameScore');
    expect(descriptor.dataExposure?.gameScore?.exposed).toBe(false);
    expect(JSON.stringify(composition)).toBe(before);
  });
  it('packages media normally while retaining alias bindings and all registered actions', () => {
    const { project, composition } = fixture();
    const result = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
      getExportProfile('realtime'),
    );
    expect(result.valid, result.errors.join('\n')).toBe(true);
    expect(result.manifest.supportsNonRealTime).toBe(false);
    expect(result.manifest.customActions?.map((action) => action.id)).toEqual([
      'increment',
      'done',
    ]);
    const audio = result.resources.filter((resource) => resource.mimeType === 'audio/wav');
    expect(audio).toHaveLength(1);
    expect(result.descriptor!.mediaCues![0]!.sources[0]).toMatchObject({ src: audio[0]!.path });
    expect(result.descriptor!.functions![0]!.media).toEqual({ music: 'music' });
    expect(result.mainJs).toContain('"inputs":{"score":"gameScore"}');
  });
  it.each(['non-realtime', 'dual'] as const)('rejects the %s profile explicitly', (profile) => {
    const { project, composition } = fixture();
    const result = buildExportArtifactsWithRuntime(
      project,
      composition,
      'class GraphicElement {}',
      getExportProfile(profile),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('uses Functions');
  });
});

describe('coordinated function compilation', () => {
  function coordinatedFixture(): CoordinatedExportInput {
    const { project, composition, definition: counter } = fixture();
    delete counter.media;
    composition.mediaCues = [];
    composition.assets = [];
    const definition: TransitionLogicDefinition = {
      version: 4,
      id: 'logic',
      name: 'Game',
      defaultTransitionId: 'cut',
      slots: [{ id: 'game', name: 'Game', order: 0 }],
      states: [{ id: 'game-on', name: 'Game', slotId: 'game', templateId: 'game' }],
      transitions: [
        {
          id: 'cut',
          name: 'Cut',
          durationFrames: 0,
          outgoingFrames: 0,
          incomingStartFrame: 0,
          incomingFrames: 0,
          sharedFrames: 0,
          easing: 'linear',
        },
      ],
      routes: [],
      sharedInstances: [],
      initialSharedValues: [],
    };
    return {
      id: 'game-set',
      name: 'Game set',
      definition,
      templates: [{ id: 'game', name: 'Game', project }],
      componentAssets: [],
    };
  }
  const runtime = 'class CoordinatedGraphicElement {}';

  it.each([undefined, getExportProfile('realtime')])(
    'retains per-template Functions, private fields and on-air actions with profile %j',
    (profile) => {
      const input = coordinatedFixture();
      const second = structuredClone(input.templates[0]!);
      second.id = 'replay';
      second.name = 'Replay';
      second.project.compositions[0]!.dataFields[0]!.key = 'replayScore';
      input.templates.push(second);
      input.definition.states.push({
        id: 'replay-on',
        name: 'Replay',
        slotId: 'game',
        templateId: 'replay',
      });
      const before = structuredClone(input);
      const result = buildCoordinatedExportArtifactsWithRuntime(input, runtime, profile);
      expect(result.valid, result.errors.join('\n')).toBe(true);
      expect(result.manifest).toMatchObject({ supportsRealTime: true, supportsNonRealTime: false });
      const guide = result.resources.find((resource) => resource.path === 'README.md')!.data;
      expect(guide).toContain('requires real-time playback');
      expect(guide).not.toContain('setActionsSchedule');
      const discovery = result.manifest.v_ografDiscovery;
      if (discovery?.kind !== 'package') throw new Error('Expected package discovery');
      expect(discovery.catalog.states).toHaveLength(2);
      for (const state of discovery.catalog.states) {
        const key = state.templateId === 'game' ? 'gameScore' : 'replayScore';
        const owner = result.transitionDescriptor!.templates.find(
          (t) => t.id === state.templateId,
        )!;
        expect(owner.descriptor.functions).toMatchObject([
          {
            id: 'counter',
            inputs: { score: key },
            outputs: { score: key },
            actions: ['increment'],
            emits: { finished: 'done' },
            initialState: { count: 0 },
          },
        ]);
        expect(result.mainJs).toContain(JSON.stringify(owner.descriptor.functions));
        expect(owner.dataDefaults).toHaveProperty(key);
        expect(state.defaults).not.toHaveProperty(key);
        expect(state.actions.map((action) => action.id)).toEqual(['increment', 'done']);
      }
      expect(
        result.manifest.customActions?.find((action) => action.id === 'template.action'),
      ).toMatchObject({
        schema: { properties: { actionId: { enum: ['increment', 'done'] } } },
      });
      expect(input).toEqual(before);
    },
  );

  it.each(['non-realtime', 'dual'] as const)(
    'rejects coordinated %s with the template name',
    (mode) => {
      const result = buildCoordinatedExportArtifactsWithRuntime(
        coordinatedFixture(),
        runtime,
        getExportProfile(mode),
      );
      expect(result.valid).toBe(false);
      expect(result.errors.join('\n')).toMatch(/Template "Game": .*uses Functions.*real-time/);
    },
  );

  it('still checks action references and blocks media cues in coordinated playback', () => {
    const input = coordinatedFixture();
    const { project, definition } = fixture();
    definition.actions.push('missing');
    input.templates[0]!.project = project;
    const result = buildCoordinatedExportArtifactsWithRuntime(
      input,
      runtime,
      getExportProfile('realtime'),
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('references missing custom action missing');
    expect(result.errors.join('\n')).toContain('Media cues require standalone template playout');
  });
});
