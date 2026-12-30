import { describe, expect, it, vi } from 'vitest';
import {
  createProject,
  createCustomActionDefinition,
  createFieldDefinition,
  createKeyframe,
  createTransition,
  type TransitionLogicDefinition,
} from '@ograf-editor/scene-model';
import { buildExportArtifactsWithRuntime } from './buildExportArtifacts';
import { buildCoordinatedExportArtifactsWithRuntime } from './buildCoordinatedExportArtifacts';
import { buildIndependentPreviewHtml, buildOfflinePreviewHtml } from './offlinePreview';
import {
  DEFAULT_NODOS_PLAYBACK,
  nodosLanePins,
  resolveNodosPlaybackOptions,
} from './nodosPlayback';
import { NODOS_INPUT_RUNTIME } from './offlinePreviewAssets';

const options = { playback: true, selectors: true, actions: true, startOnAir: false };
function project(extraStep = false) {
  const project = createProject({ supportsRealTime: true, supportsNonRealTime: false });
  const c = project.compositions[0]!;
  c.customActions = [createCustomActionDefinition({ name: 'Flash', actionId: 'flash' })];
  if (extraStep) {
    c.keyframes.splice(2, 0, createKeyframe({ name: 'Details', role: 'step' }));
    c.transitions = c.keyframes.slice(1).map((k, i) => createTransition(c.keyframes[i]!.id, k.id));
  }
  return project;
}
function member(id: string, extraStep = false) {
  const item = project(extraStep);
  const artifacts = buildExportArtifactsWithRuntime(
    item,
    item.compositions[0]!,
    'class GraphicElement {}',
  );
  return { id, name: id, artifacts };
}
function page(html: string) {
  const inputs = JSON.parse(
    html.match(/id="nodos-inputs" type="application\/json">([\s\S]*?)<\/script>/)![1]!,
  );
  const payload = JSON.parse(html.match(/id="ograf-package">([\s\S]*?)<\/script>/)![1]!);
  expect(inputs).toEqual(payload.nodos.inputs);
  return { inputs, payload, playback: payload.nodos.playback };
}
function definition(): TransitionLogicDefinition {
  return {
    version: 6,
    id: 'cast',
    name: 'Cast',
    defaultTransitionId: 'cut',
    slots: [
      { id: 'programme', name: 'Programme', order: 0 },
      { id: 'ticker', name: 'News', order: 1 },
    ],
    states: [
      { id: 'two', name: 'Two', slotId: 'programme', templateId: 'feed' },
      { id: 'news', name: 'News', slotId: 'ticker', templateId: 'feed' },
      { id: 'left', name: 'Left', slotId: 'programme', templateId: 'feed' },
    ],
    transitions: [
      {
        id: 'cut',
        name: 'Cut',
        durationFrames: 0,
        outgoingFrames: 0,
        incomingFrames: 0,
        incomingStartFrame: 0,
        sharedFrames: 0,
        easing: 'linear',
        contentMotion: 'fade',
      },
    ],
    routes: [],
    sharedInstances: [],
    initialSharedValues: [],
  };
}

describe('Nodos HTML pin declarations', () => {
  it.each(['single', 'independent', 'coordinated'] as const)(
    'starts a default %s export once, even with stale unwired transport values',
    async (mode) => {
      const first = member('Host', true);
      const defaults = resolveNodosPlaybackOptions(DEFAULT_NODOS_PLAYBACK, mode);
      const artifacts =
        mode === 'coordinated'
          ? buildCoordinatedExportArtifactsWithRuntime(
              {
                id: 'cast',
                name: 'Cast',
                definition: definition(),
                templates: [{ id: 'feed', name: 'Feed', project: project() }],
                componentAssets: [],
              },
              'class CoordinatedGraphicElement {}',
            )
          : first.artifacts;
      const html =
        mode === 'independent'
          ? buildIndependentPreviewHtml('Desk', [first, member('Guest')], defaults)
          : buildOfflinePreviewHtml(artifacts, defaults);
      const { payload } = page(html);
      expect(payload.nodos).toEqual(artifacts.nodosInputContract);
      expect(payload.nodos.playback).toBeUndefined();
      if (mode === 'independent') expect(payload.templates).toHaveLength(2);

      const unwired = {
        Show: false,
        Step: 0,
        Template: 0,
        programme: 0,
        ticker: 0,
        'Action.flash': false,
      };
      let send!: (pins: typeof unwired) => void;
      const report = vi.fn();
      const binding = new Function(
        'window',
        NODOS_INPUT_RUNTIME + ';return createNodosInputBinding;',
      )({
        nodos: {
          onData(cb: typeof send) {
            send = cb;
            cb(unwired);
          },
        },
      })(payload.nodos, {}, report);
      const play = vi.fn();
      const target = { updateAction: vi.fn(), stopAction: vi.fn(), customAction: vi.fn() };
      expect(await binding.start(target, async () => {}, play)).toBe(true);
      await send(unwired);
      expect(play).toHaveBeenCalledOnce();
      expect(target.updateAction).not.toHaveBeenCalled();
      expect(target.stopAction).not.toHaveBeenCalled();
      expect(target.customAction).not.toHaveBeenCalled();
      expect(report).not.toHaveBeenCalled();
      binding.dispose();
    },
  );

  it('keeps legacy exports unchanged and only adds a Step selector for multiple steps', () => {
    const { artifacts } = member('One');
    const initial = structuredClone(artifacts);
    expect(page(buildOfflinePreviewHtml(artifacts)).playback).toBeUndefined();
    const { inputs, playback } = page(buildOfflinePreviewHtml(artifacts, options));
    expect(inputs).toEqual([
      { name: 'Show', type: 'bool' },
      { name: 'Action.flash', type: 'bool', displayName: 'Flash' },
    ]);
    expect(playback).toMatchObject({
      mode: 'single',
      stepCount: 1,
      startOnAir: false,
      show: 'Show',
    });
    expect(
      page(buildOfflinePreviewHtml(member('Two', true).artifacts, options)).playback,
    ).toMatchObject({ step: 'Step', stepCount: 2 });
    expect(artifacts).toEqual(initial);
  });
  it('keeps data names, skips actions needing arguments and allocates alternative control names', () => {
    const p = project(true),
      c = p.compositions[0]!;
    c.dataFields = ['Show', 'Show_2', 'Step'].map((key) =>
      createFieldDefinition('text', { key, label: key }),
    );
    c.nodosInputFieldIds = c.dataFields.map((f) => f.id);
    const a = buildExportArtifactsWithRuntime(p, c, 'class GraphicElement {}');
    const auto = page(buildOfflinePreviewHtml(a, DEFAULT_NODOS_PLAYBACK));
    expect(auto.inputs.map((input: { name: string }) => input.name)).toEqual([
      'Show',
      'Show_2',
      'Step',
    ]);
    expect(auto.playback).toBeUndefined();
    a.manifest.customActions!.push({
      id: 'loop.next',
      name: 'Next',
      schema: { required: ['groupId'] },
    });
    const { inputs, playback } = page(buildOfflinePreviewHtml(a, options));
    expect(inputs.slice(0, 3).map((p: { name: string }) => p.name)).toEqual([
      'Show',
      'Show_2',
      'Step',
    ]);
    expect(playback).toMatchObject({
      show: 'Show_3',
      step: 'Step_2',
      actions: [{ id: 'flash', pin: 'Action.flash' }],
    });
  });
  it('preserves native member modules, field filtering, distinct steps and action IDs in a plain set', () => {
    const a = member('Host'),
      b = member('Reporter</script>', true);
    for (const m of [a, b]) {
      const contract = m.artifacts.nodosInputContract;
      if (!contract || 'error' in contract) throw Error('Fixture error');
      contract.inputs.push({ name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' });
    }
    const contract = b.artifacts.nodosInputContract;
    if (!contract || 'error' in contract) throw Error('Fixture error');
    contract.inputs.push({ name: 'Score', type: 'int' });
    const { payload, inputs, playback } = page(
      buildIndependentPreviewHtml('Desk', [a, b], options),
    );
    expect(payload.templates.map((e: { name: string }) => e.name)).toEqual([a.name, b.name]);
    expect(payload.templates[1].mainJs).toBe(b.artifacts.mainJs);
    expect(payload.mainJs).toBeUndefined();
    expect(inputs.map((i: { name: string }) => i.name)).toEqual([
      'TextureInput1',
      'Score',
      'Show',
      'Step',
      'Template',
      'Action.0.flash',
      'Action.1.flash',
    ]);
    expect(playback).toMatchObject({
      mode: 'independent',
      template: 'Template',
      members: [
        { stepCount: 1, inputs: [] },
        { stepCount: 2, inputs: ['Score'] },
      ],
      actions: [{ templateIndex: 0 }, { templateIndex: 1 }],
    });
    expect(page(buildIndependentPreviewHtml('Desk', [a], options)).playback.mode).toBe('single');
  });
  it('gives each lane a stable selector in state order without a competing global Show', () => {
    const a = buildCoordinatedExportArtifactsWithRuntime(
      {
        id: 'cast',
        name: 'Cast',
        definition: definition(),
        templates: [{ id: 'feed', name: 'Feed', project: project() }],
        componentAssets: [],
      },
      'class CoordinatedGraphicElement {}',
    );
    const { inputs, playback } = page(buildOfflinePreviewHtml(a, options));
    expect(inputs.map((i: { name: string }) => i.name)).toEqual([
      'slots',
      'programme',
      'ticker',
      'Action.programme.flash',
      'Action.ticker.flash',
    ]);
    expect(playback.show).toBeUndefined();
    expect(playback.lanes).toEqual([
      { pin: 'programme', slotId: 'programme', states: ['two', 'left'] },
      { pin: 'ticker', slotId: 'ticker', states: ['news'] },
    ]);
    expect(playback.actions).toEqual([
      { pin: 'Action.programme.flash', slotId: 'programme', id: 'flash' },
      { pin: 'Action.ticker.flash', slotId: 'ticker', id: 'flash' },
    ]);
    const basic = page(
      buildOfflinePreviewHtml(a, {
        ...options,
        selectors: false,
        actions: false,
        startOnAir: true,
      }),
    );
    expect(basic.playback).toMatchObject({
      show: 'Show',
      lanes: [],
      actions: [],
      startOnAir: true,
    });
  });
  it('handles reserved, invalid and colliding lane IDs deterministically', () => {
    const d = definition();
    const ids = [
      'URL',
      'slots',
      'TextureInput1',
      'foo?',
      'foo/',
      '9-1',
      'constructor',
      '🟢'.repeat(90),
    ];
    d.slots = ids.map((id, order) => ({ id, name: id, order }));
    d.states = ids.map((slotId, i) => ({
      id: 'state' + i,
      name: 'Template',
      slotId,
      templateId: 'feed',
    }));
    const pins = nodosLanePins(d).map((lane) => lane.pin);
    expect(pins.slice(0, 7)).toEqual([
      'URL_2',
      'slots_2',
      'TextureInput1_2',
      'foo_',
      'foo__2',
      'Control.9-1',
      'Control.constructor',
    ]);
    expect(pins.every((p) => /^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(p))).toBe(true);
  });
  it('checks conflicts and the 64-pin limit after combining data and control pins', () => {
    const a = member('A'),
      b = member('B');
    if (
      !a.artifacts.nodosInputContract ||
      'error' in a.artifacts.nodosInputContract ||
      !b.artifacts.nodosInputContract ||
      'error' in b.artifacts.nodosInputContract
    )
      throw Error('Fixture error');
    a.artifacts.nodosInputContract.inputs = [{ name: 'Score', type: 'int' }];
    b.artifacts.nodosInputContract.inputs = [{ name: 'Score', type: 'string' }];
    expect(page(buildIndependentPreviewHtml('Cast', [a, b])).inputs).toEqual([
      { name: 'Score', type: 'int' },
    ]);
    expect(() => buildIndependentPreviewHtml('Cast', [a, b], options)).toThrow(/conflicting types/);
    a.artifacts.nodosInputContract.inputs = Array.from({ length: 63 }, (_, i) => ({
      name: 'Score' + i,
      type: 'int',
    }));
    expect(() => buildOfflinePreviewHtml(a.artifacts, options)).toThrow(/64/);
    expect(
      page(buildOfflinePreviewHtml(a.artifacts, { ...options, actions: false })).inputs,
    ).toHaveLength(64);
  });
  it('cannot strand a page off air with no way to take it in', () => {
    expect(
      resolveNodosPlaybackOptions({ ...options, playback: false }, 'independent'),
    ).toMatchObject({ startOnAir: true });
    expect(resolveNodosPlaybackOptions(options, 'coordinated')).toMatchObject({
      startOnAir: false,
      playback: false,
    });
  });
});
