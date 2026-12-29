import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createComposition,
  createLayerOfKind,
  createMediaPaint,
  type MediaPaintQuality,
} from '@ograf-editor/scene-model';
import { captureMediaQuality, stripMediaQuality } from './captureMediaQuality';

const read = vi.hoisted(() => vi.fn<(host: HTMLElement) => MediaPaintQuality | undefined>());
vi.mock('@ograf-editor/ograf-runtime', () => ({ readMediaPaintQuality: read }));

const quality: MediaPaintQuality = {
  sourceKind: 'live',
  source: { width: 1920, height: 1080 },
  sourceCrop: { width: 1080, height: 1080 },
  backing: { width: 1024, height: 1024 },
  display: { width: 1024, height: 1024 },
  issues: [],
};

function mediaComposition() {
  const layer = createLayerOfKind('rectangle');
  if (layer.element.type !== 'rectangle') throw new Error('Expected a rectangle');
  layer.element.fill = createMediaPaint({
    source: { kind: 'live', tag: 'TextureInput1', inputType: 'nodos' },
  });
  return { layer, composition: createComposition({ layers: [layer] }) };
}

const root = (...nodes: unknown[]) => ({ querySelectorAll: () => nodes }) as unknown as ParentNode;

describe('browser capture media diagnostics', () => {
  beforeEach(() => {
    read.mockReset();
  });

  it('samples the layer render host on each tile and preserves output resolution', () => {
    const { layer, composition } = mediaComposition();
    const host = { dataset: { agentCaptureLayerId: layer.id } };
    const small = { ...quality, display: { width: 256, height: 256 } };
    read.mockReturnValueOnce(small).mockReturnValueOnce(quality);
    const tiles = [0, 24].map((frame) =>
      captureMediaQuality(composition, root(host), 'composition', frame),
    );
    expect(read).toHaveBeenCalledWith(host);
    expect(stripMediaQuality(tiles)).toEqual({
      mediaQuality: [
        { layerId: layer.id, frame: 0, quality: small },
        { layerId: layer.id, frame: 24, quality },
      ],
    });
  });

  it('distinguishes a missing host from an unavailable source on a measured replay', () => {
    const { layer, composition } = mediaComposition();
    expect(captureMediaQuality(composition, null, 'replay').mediaQuality).toEqual([
      { layerId: layer.id, quality: null },
    ]);
    const unavailable: MediaPaintQuality = {
      ...quality,
      sourceKind: 'unavailable',
      source: null,
      sourceCrop: null,
      issues: ['source-unavailable'],
    };
    read.mockReturnValue(unavailable);
    const shadow = root({ dataset: { ografLayerId: layer.id } });
    expect(captureMediaQuality(composition, shadow, 'replay').mediaQuality).toEqual([
      { layerId: layer.id, quality: unavailable },
    ]);
  });

  it('reads the viewport content host and does not report nonmedia layers', () => {
    const { layer, composition } = mediaComposition();
    const outer = { dataset: { layerId: layer.id } } as unknown as HTMLElement;
    const text = { dataset: { layerId: 'caption' } };
    read.mockImplementation((host) => (host === outer ? quality : undefined));
    expect(captureMediaQuality(composition, root(outer, text), 'viewport')).toEqual({
      mediaQuality: [{ layerId: layer.id, quality }],
    });
    expect(captureMediaQuality(createComposition({ layers: [] }), root(text), 'viewport')).toEqual(
      {},
    );
    expect(stripMediaQuality([{}, {}])).toEqual({});
  });

  it('bounds expanded layer reports and surfaces truncation on strips', () => {
    const clones = Array.from({ length: 65 }, (_, i) => ({
      dataset: { ografLayerId: 'clone-' + i },
    }));
    read.mockReturnValue(quality);
    const report = captureMediaQuality(
      createComposition({ layers: [] }),
      root(...clones),
      'replay',
    );
    expect(report.mediaQuality).toHaveLength(64);
    expect(report.mediaQualityTruncated).toBe(true);
    expect(stripMediaQuality([{}, report]).mediaQualityTruncated).toBe(true);
  });
});
