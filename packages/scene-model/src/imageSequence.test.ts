import { describe, expect, it } from 'vitest';
import { validateProject } from '@ograf-editor/validation';
import {
  createComposition,
  createDefaultTransform,
  createImageSequenceElement,
  createImageSequenceLayer,
  createLayerKeyframe,
  createLayerLoopClip,
  createLayerOfKind,
  createLayerPropertyKeyframe,
  createProject,
  getLayerAnimatableProperties,
  getResolvedLayerAnimationTracks,
  imageSequenceFrameIndex,
  migrateProject,
  resetLayerPropertyAnimation,
  retimeAnimationPhase,
  sampleImageSequenceSourceFrame,
} from './index';

function sequenceFixture() {
  const layer = {
    ...createImageSequenceLayer(),
    keyframes: [createLayerKeyframe(0, createDefaultTransform())],
    element: createImageSequenceElement({
      frames: [
        'data:image/png;base64,AAAA',
        'data:image/png;base64,AAAB',
        'data:image/png;base64,AAAC',
      ],
      fps: 10,
      loop: false,
      startFrame: 5,
    }),
  };
  const composition = createComposition({ frameRate: 25, layers: [layer] });
  const project = createProject({ compositions: [composition], mainCompositionId: composition.id });
  return { composition, layer, project };
}

describe('image sequence timing', () => {
  it('holds the first image until the delayed playback advances and can loop or stop', () => {
    const { layer } = sequenceFixture();
    expect(
      [0, 199, 200, 299, 300, 400, 500].map((ms) => imageSequenceFrameIndex(layer.element, ms, 25)),
    ).toEqual([0, 0, 0, 0, 1, 2, 2]);
    expect(imageSequenceFrameIndex({ ...layer.element, loop: true }, 500, 25)).toBe(0);
    expect(imageSequenceFrameIndex({ ...layer.element, frames: [] }, 500, 25, 10)).toBe(0);
  });

  it('resolves an exact output frame even when frame-to-millisecond conversion loses precision', () => {
    const { layer } = sequenceFixture();
    const sequence = { ...layer.element, fps: 30, startFrame: 2 };
    expect(imageSequenceFrameIndex(sequence, (1000 * 3) / 30, 30)).toBe(1);
  });

  it('interpolates reverse playback and snaps or clamps only the displayed source frame', () => {
    const { layer } = sequenceFixture();
    const track = [createLayerPropertyKeyframe(0, 3), createLayerPropertyKeyframe(8, 1)];
    const sourceFrame = sampleImageSequenceSourceFrame(track, 5);
    expect(sourceFrame).toBe(1.75);
    expect(imageSequenceFrameIndex(layer.element, 5000, 25, sourceFrame)).toBe(1);
    expect(imageSequenceFrameIndex(layer.element, 0, 25, 99)).toBe(2);
    expect(imageSequenceFrameIndex(layer.element, 0, 25, -0.5)).toBe(0);
    expect(sampleImageSequenceSourceFrame([], 5)).toBeUndefined();
  });

  it('retains the optional start and keys on load and returns to automatic playback on reset', () => {
    const { composition, layer, project } = sequenceFixture();
    expect(getLayerAnimatableProperties(layer)).toContain('sourceFrame');
    expect(getLayerAnimatableProperties(createLayerOfKind('rectangle'))).not.toContain(
      'sourceFrame',
    );
    expect(getResolvedLayerAnimationTracks(layer).sourceFrame).toBeUndefined();
    expect(validateProject(project).errors).toEqual([]);

    // A shortened source sequence remains valid. Authored values are preserved and range-clamped
    // during sampling so replacing the resource list can restore the original timing.
    layer.animationTracks.sourceFrame = [createLayerPropertyKeyframe(0, 5)];
    const migratedLayer = migrateProject(project).compositions[0]!.layers[0]!;
    expect(migratedLayer.element).toMatchObject({ type: 'image-sequence', startFrame: 5 });
    expect(getResolvedLayerAnimationTracks(migratedLayer).sourceFrame?.[0]?.value).toBe(5);
    expect(validateProject(project).errors).toEqual([]);

    expect(resetLayerPropertyAnimation(layer, 'sourceFrame', 9, { composition })).toBe(2);
    expect(getResolvedLayerAnimationTracks(layer).sourceFrame).toBeUndefined();
    expect(validateProject(project).errors).toEqual([]);
  });

  it('rejects non-integer placement, invalid key values and local-loop keys', () => {
    const { layer, project } = sequenceFixture();
    layer.element.startFrame = -1;
    layer.animationTracks.sourceFrame = [createLayerPropertyKeyframe(0, 1.5)];
    layer.loop = createLayerLoopClip({
      tracks: { sourceFrame: [createLayerPropertyKeyframe(0, 1)] },
    });
    expect(validateProject(project).errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Sequence Start must be a non-negative integer frame'),
        expect.stringContaining('Source Frame key values must be positive integers'),
        expect.stringContaining('Source Frame keys must be on the main timeline'),
      ]),
    );
  });

  it('retimes the start marker and timeline keys without changing their source frame numbers', () => {
    const { composition, layer } = sequenceFixture();
    layer.animationTracks.sourceFrame = [createLayerPropertyKeyframe(9, 3)];
    retimeAnimationPhase(composition, 'in', 24);
    expect(layer.element.startFrame).toBe(10);
    expect(layer.animationTracks.sourceFrame[0]).toMatchObject({ frame: 18, value: 3 });
  });
});
