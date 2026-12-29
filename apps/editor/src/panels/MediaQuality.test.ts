import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createComposition,
  createLayerOfKind,
  createMediaPaint,
  createRectangleElement,
  type MediaPaintQuality,
} from '@ograf-editor/scene-model';
import { registerEditorPreviewSource } from '../state/editorPreviewSourceStore';
import { MediaQualityReadout } from './MediaQuality';
import { editorMediaQaIssues, mediaQualityStore } from './mediaQualityDiagnostics';

const runtime = vi.hoisted(() => ({
  read: vi.fn<(host: HTMLElement) => MediaPaintQuality | undefined>(),
  subscribe: vi.fn<(host: HTMLElement, listener: () => void) => () => void>(),
}));
vi.mock('@ograf-editor/ograf-runtime', () => ({
  readMediaPaintQuality: runtime.read,
  subscribeMediaPaintQuality: runtime.subscribe,
}));

const size = { width: 1024, height: 1024 };
const quality: MediaPaintQuality = {
  sourceKind: 'live',
  source: size,
  sourceCrop: size,
  backing: size,
  display: size,
  issues: [],
};
const render = (quality?: MediaPaintQuality) =>
  renderToStaticMarkup(createElement(MediaQualityReadout, { quality }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('editor media quality', () => {
  it('reports measured dimensions and keeps source and canvas warnings independent', () => {
    const normal = render(quality);
    expect(normal).toContain('Live source');
    expect(normal).toContain('Backing canvas');
    expect(normal).toContain('Display');
    expect(normal).not.toContain('Source crop');
    expect(normal).not.toContain('Check resolution');
    const cropped = render({
      ...quality,
      sourceCrop: { width: 256, height: 1024 },
      issues: ['source-undersized'],
    });
    expect(cropped).toContain('Source crop');
    expect(cropped).toContain('256 × 1024');
    expect(cropped).toContain('Insufficient source detail');
    expect(cropped).not.toContain('backing canvas is smaller');
    const small = render({
      ...quality,
      backing: { width: 1024, height: 256 },
      issues: ['backing-undersized'],
    });
    expect(small).toContain('1024 × 256');
    expect(small).toContain('backing canvas is smaller');
    expect(small).not.toContain('Insufficient source detail');
  });

  it('identifies missing measurements, missing frames and fallback images', () => {
    expect(render()).toContain('No measurement');
    expect(
      render({
        ...quality,
        source: null,
        sourceCrop: null,
        sourceKind: 'unavailable',
        issues: ['source-unavailable'],
      }),
    ).toContain('No source frame');
    const fallback = render({ ...quality, sourceKind: 'fallback' });
    expect(fallback).toContain('Fallback image');
    expect(fallback).toContain('live input is unmeasured');
  });

  it('follows the selected host through visibility and mount changes and detaches listeners', () => {
    let changed!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(callback: () => void) {
          changed = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.stubGlobal('CSS', { escape: (s: string) => s });
    let host: HTMLElement | null = null;
    const layer = { querySelector: () => host };
    const stage = {
      querySelector: (selector: string) => (selector.includes('"selected"') && host ? layer : null),
    };
    const root = { querySelector: () => stage } as unknown as HTMLElement;
    runtime.read.mockReturnValue(quality);
    const unsubscribe = vi.fn();
    runtime.subscribe.mockReturnValue(unsubscribe);
    const store = mediaQualityStore(root, 'selected');
    const notify = vi.fn();
    const stop = store.subscribe(notify);
    expect(store.read()).toBeUndefined();
    host = {} as HTMLElement;
    changed();
    expect(store.read()).toBe(quality);
    expect(runtime.subscribe).toHaveBeenCalledWith(host, notify);
    changed();
    expect(runtime.subscribe).toHaveBeenCalledTimes(1);
    host = null;
    changed();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(store.read()).toBeUndefined();
    host = {} as HTMLElement;
    changed();
    expect(runtime.subscribe).toHaveBeenCalledTimes(2);
    stop();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    expect(disconnect).toHaveBeenCalled();
  });

  it('takes QA measurements only from the matching stage, excluding hidden layers and guides', () => {
    const composition = createComposition();
    const layer = createLayerOfKind('rectangle');
    layer.element = createRectangleElement({
      fill: createMediaPaint({
        source: { kind: 'live', tag: 'TextureInput1', inputType: 'nodos' },
      }),
    });
    composition.layers = [
      layer,
      { ...layer, id: 'hidden', isVisible: false },
      { ...layer, id: 'guide', isGuide: true },
      createLayerOfKind('rectangle'),
    ];
    const host = { dataset: { layerId: layer.id } } as unknown as HTMLElement;
    const stop = registerEditorPreviewSource({
      projectId: 'active',
      compositionId: composition.id,
      root: { querySelectorAll: () => [host] } as unknown as HTMLElement,
      output: { x: 0, y: 0, ...size },
    });
    try {
      expect(editorMediaQaIssues('another', composition)).toMatchObject([
        { severity: 'info', layerId: layer.id },
      ]);
      expect(runtime.read).not.toHaveBeenCalled();
      runtime.read.mockReturnValue({
        ...quality,
        issues: ['backing-undersized', 'backing-limited'],
      });
      expect(editorMediaQaIssues('active', composition)).toMatchObject([
        {
          severity: 'warning',
          layerId: layer.id,
          message: expect.stringContaining('Canvas resolution limit'),
        },
      ]);
      expect(runtime.read).toHaveBeenCalledWith(host);
      runtime.read.mockReturnValue(quality);
      expect(editorMediaQaIssues('active', composition)).toEqual([]);
    } finally {
      stop();
    }
  });
});
