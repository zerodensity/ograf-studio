import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMediaPaint,
  createProject,
  createRectangleLayer,
  getElementMediaPaint,
} from '@ograf-editor/scene-model';
import { buildNodosInputDeclarations } from '@ograf-editor/codegen';
import { useProjectStore } from './projectStore';
import {
  liveMediaInputNames,
  routeLiveMediaInputToLayer,
  replaceLiveBinding,
  validLiveMediaInputName,
} from './liveMediaInputs';
import { getHistorySnapshot, resetHistory, undo } from './historyStore';

vi.useFakeTimers();
vi.stubGlobal('window', {
  clearTimeout: (timer: ReturnType<typeof setTimeout> | undefined) => clearTimeout(timer),
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('direct live input routing', () => {
  beforeEach(() => {
    useProjectStore.getState().loadProject(createProject());
    resetHistory();
  });

  it('routes directly to the selected rectangle without creating a cue or target reference, and supports undo', () => {
    const state = useProjectStore.getState();
    const layerId = state.addLayer('rectangle');
    const before = useProjectStore.getState().project;
    resetHistory();
    expect(routeLiveMediaInputToLayer(layerId, 'TextureInput1')).toBe(true);
    const project = useProjectStore.getState().project;
    const composition = project.compositions[0]!;
    expect(composition.mediaCues).toEqual([]);
    expect(
      getElementMediaPaint(composition.layers.find((layer) => layer.id === layerId)!.element)
        ?.source,
    ).toEqual({ kind: 'live', inputType: 'nodos', tag: 'TextureInput1' });
    expect(buildNodosInputDeclarations(composition)).toEqual([
      { name: 'TextureInput1', type: 'nos.sys.vulkan.Texture' },
    ]);
    expect(project).toMatchObject({ supportsRealTime: true, supportsNonRealTime: false });
    expect(routeLiveMediaInputToLayer(layerId, 'TextureInput1')).toBe(true);
    expect(getHistorySnapshot().past).toHaveLength(1);
    undo();
    expect(useProjectStore.getState().project).toEqual(before);
  });

  it('redirects an existing input to another object and keeps each object’s framing', () => {
    const project = createProject();
    const composition = project.compositions[0]!;
    const first = createRectangleLayer(),
      second = createRectangleLayer();
    if (!('fill' in first.element) || !('fill' in second.element))
      throw new Error('Expected fills');
    first.element.fill = createMediaPaint({ source: { kind: 'live', tag: 'TextureInput1' } });
    second.element.fill = createMediaPaint({
      source: { kind: 'clip', src: 'video.mp4' },
      fit: 'contain',
      positionX: 0.2,
    });
    composition.layers = [first, second];
    useProjectStore.getState().loadProject(project);
    expect(routeLiveMediaInputToLayer(second.id, 'TextureInput1')).toBe(true);
    const current = useProjectStore.getState().project.compositions[0]!;
    expect(liveMediaInputNames(current)).toEqual(['TextureInput1']);
    expect(getElementMediaPaint(current.layers[1]!.element)).toMatchObject({
      fit: 'contain',
      positionX: 0.2,
      source: { kind: 'live', tag: 'TextureInput1' },
    });
    expect(current.mediaCues).toEqual([]);
  });

  it('distinguishes equal names across types and keeps fallback and framing on reroute and undo', () => {
    const project = createProject();
    const c = project.compositions[0]!;
    const rect = createRectangleLayer();
    if (!('fill' in rect.element)) throw Error('Expected fill');
    rect.element.fill = createMediaPaint({
      source: {
        kind: 'live',
        inputType: 'nodos',
        tag: 'TextureInput7',
        fallback: 'https://example.test/poster.png',
      },
      fit: 'contain',
    });
    c.layers = [rect];
    useProjectStore.getState().loadProject(project);
    const current = () => useProjectStore.getState().project.compositions[0]!;
    const paint = () => getElementMediaPaint(current().layers[0]!.element);
    resetHistory();
    expect(routeLiveMediaInputToLayer(rect.id, 'TextureInput7', 'other', ' Camera feed ')).toBe(
      true,
    );
    expect(paint()).toMatchObject({
      fit: 'contain',
      source: {
        inputType: 'other',
        tag: 'TextureInput7',
        studioLabel: 'Camera feed',
        fallback: 'https://example.test/poster.png',
      },
    });
    expect(liveMediaInputNames(current(), 'other')).toEqual(['TextureInput7']);
    expect(liveMediaInputNames(current(), 'nodos')).toEqual([]);
    expect(buildNodosInputDeclarations(current())).toEqual([]);
    expect(routeLiveMediaInputToLayer(rect.id, 'TextureInput7', 'other', '')).toBe(true);
    expect(paint()?.source).not.toHaveProperty('studioLabel');
    expect(routeLiveMediaInputToLayer(rect.id, 'TextureInput7', 'nodos')).toBe(true);
    expect(buildNodosInputDeclarations(current())).toEqual([
      { name: 'TextureInput7', type: 'nos.sys.vulkan.Texture' },
    ]);
    undo();
    expect(paint()?.source).toMatchObject({ inputType: 'other', tag: 'TextureInput7' });
  });
  it('uses the same name rules as the live media model before editing', () => {
    const id = useProjectStore.getState().addLayer('rectangle');
    for (const name of [
      'Main Camera — İstanbul',
      'یک کیمرہ',
      'camera/input',
      'Output',
      'TextureInput17',
    ]) {
      expect(validLiveMediaInputName(name, 'nodos')).toBe(false);
      expect(routeLiveMediaInputToLayer(id, name, 'nodos')).toBe(false);
      expect(routeLiveMediaInputToLayer(id, name, 'other')).toBe(true);
      expect(
        buildNodosInputDeclarations(useProjectStore.getState().project.compositions[0]!),
      ).toEqual([]);
    }
    const before = useProjectStore.getState().project;
    for (const name of ['', '   ', 'A\u0000B', 'x'.repeat(129)])
      expect(routeLiveMediaInputToLayer(id, name, 'other')).toBe(false);
    for (const name of [
      'TextureInput0',
      'TextureInput01',
      'textureinput1',
      'TextureInput17',
      ' TextureInput1',
      'TextureInput16 ',
    ])
      expect(routeLiveMediaInputToLayer(id, name)).toBe(false);
    expect(useProjectStore.getState().project).toBe(before);
  });
  it('preserves cue identity and fallback while clearing the custom label for a Nodos slot', () => {
    const cue = {
      kind: 'live' as const,
      id: 'source-id',
      name: 'Program',
      tag: 'Camera',
      inputType: 'other' as const,
      studioLabel: 'Camera A',
      fallback: 'asset:source',
    };
    expect(
      replaceLiveBinding(cue, { kind: 'live', tag: 'TextureInput16', inputType: 'nodos' }),
    ).toEqual({
      kind: 'live',
      id: 'source-id',
      name: 'Program',
      tag: 'TextureInput16',
      inputType: 'nodos',
      fallback: 'asset:source',
    });
  });
  it('refuses missing, locked or unsupported targets and invalid input names', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    useProjectStore.getState().toggleLayerLock(layerId);
    const before = useProjectStore.getState().project;
    expect(routeLiveMediaInputToLayer(layerId, 'TextureInput1')).toBe(false);
    expect(routeLiveMediaInputToLayer('missing', 'TextureInput1')).toBe(false);
    for (const name of ['', 'input with spaces', 'Output', 'camera/input']) {
      expect(validLiveMediaInputName(name)).toBe(false);
      expect(routeLiveMediaInputToLayer(layerId, name)).toBe(false);
    }
    expect(useProjectStore.getState().project).toBe(before);
  });

  it('rejects pin names that cannot be saved as Media tags without changing the project or history', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const before = useProjectStore.getState().project;
    resetHistory();
    for (const name of ['_camera', '_TextureInput1']) {
      expect(validLiveMediaInputName(name)).toBe(false);
      expect(routeLiveMediaInputToLayer(layerId, name)).toBe(false);
    }
    expect(useProjectStore.getState().project).toBe(before);
    expect(getHistorySnapshot().past).toHaveLength(0);
    expect(validLiveMediaInputName('TextureInput1')).toBe(true);
  });
});
