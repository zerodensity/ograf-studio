import { describe, expect, it } from 'vitest';
import {
  createMediaPaint,
  mediaPaintAssetReferences,
  liveInputError,
  liveInputForPlayback,
  normalizeMediaPaint,
  validateMediaPaint,
} from './mediaPaint';

describe('media paint', () => {
  it('normalizes portable clip defaults and asset references', () => {
    const paint = createMediaPaint({ source: { kind: 'clip', src: ' asset:clip ' } });
    expect(paint).toMatchObject({
      type: 'media',
      source: { kind: 'clip', src: 'asset:clip' },
      fit: 'cover',
      positionX: 0.5,
      positionY: 0.5,
      loop: true,
      speed: 1,
      offsetMs: 0,
      trimEndMs: null,
      timelineStartMs: 0,
      muted: true,
    });
    expect(mediaPaintAssetReferences(paint)).toEqual(['asset:clip']);
    expect(validateMediaPaint(paint)).toEqual([]);
  });

  it('normalizes the renderer-only live contract and fallback', () => {
    const paint = normalizeMediaPaint({
      source: { kind: 'live', tag: ' camera.program ', fallback: ' asset:poster ' },
      speed: 99,
      positionX: -1,
    });
    expect(paint).toMatchObject({
      source: { kind: 'live', tag: 'camera.program', fallback: 'asset:poster' },
      speed: 16,
      positionX: 0,
    });
    expect(mediaPaintAssetReferences(paint)).toEqual(['asset:poster']);
    expect(validateMediaPaint(paint)).toEqual([]);
  });

  it('validates the route, even when two inputs have the same name', () => {
    const nodos = { kind: 'live', inputType: 'nodos', tag: 'TextureInput1' } as const;
    for (let index = 1; index <= 16; index++) {
      const source = { ...nodos, tag: 'TextureInput' + index };
      expect(validateMediaPaint(createMediaPaint({ source }))).toEqual([]);
      expect(liveInputError(source, 'cue')).toBeUndefined();
    }
    for (const tag of [
      'TextureInput0',
      'TextureInput01',
      'textureinput1',
      'TextureInput17',
      ' TextureInput1 ',
      'WebcamMain',
    ]) {
      expect(validateMediaPaint(createMediaPaint({ source: { ...nodos, tag } })).join(' ')).toMatch(
        /TextureInput1/,
      );
      expect(liveInputError({ ...nodos, tag }, 'cue')).toMatch(/TextureInput1/);
    }
    for (const tag of [
      'TextureInput1',
      'Front Camera 01',
      'Kamera İki',
      'کیمرہ',
      'Output',
      'camera/program',
    ]) {
      const source = {
        kind: 'live',
        inputType: 'other',
        tag,
        studioLabel: 'Desk',
        fallback: 'asset:standby',
      } as const;
      expect(createMediaPaint({ source }).source).toEqual(source);
      expect(liveInputError(source, 'cue')).toBeUndefined();
      expect(liveInputForPlayback(source)).toEqual({
        kind: 'live',
        tag,
        inputType: 'other',
        fallback: 'asset:standby',
      });
    }
    for (const tag of ['', '   ', 'cam\u0000one', 'a'.repeat(129)]) {
      expect(liveInputError({ kind: 'live', inputType: 'other', tag })).toBeDefined();
    }
    expect(liveInputError({ ...nodos, inputType: 'unknown' as never })).toBeDefined();
  });

  it('rejects incomplete sources and non-muted playback', () => {
    expect(validateMediaPaint(createMediaPaint())).toContain('media clip source is required');
    expect(
      validateMediaPaint({
        ...createMediaPaint({ source: { kind: 'live', tag: 'bad tag' } }),
        muted: false as true,
      }),
    ).toEqual(
      expect.arrayContaining([
        'media paint must remain muted',
        'live media tag must be a simple renderer source identifier',
      ]),
    );
  });
});
