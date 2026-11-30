import { beforeEach, describe, expect, it } from 'vitest';
import { computeKeyframeFrames, createProject } from '@ograf-editor/scene-model';
import { getLayerTransformAtFrame, useProjectStore } from './projectStore';
import { useSelectionStore } from './selectionStore';
import { useTimelineStore } from './timelineStore';

describe('project store independent layer timelines', () => {
  beforeEach(() => {
    // Explicit 12/24-frame composition timing; newly inserted objects remain independently keyed.
    useProjectStore.getState().loadProject(createProject());
    useTimelineStore.getState().setAutoKeyframe(true);
  });

  it('adds ordinary layers fully visible at Start, Step, and End', () => {
    for (const kind of ['rectangle', 'ellipse', 'text'] as const) {
      const layerId = useProjectStore.getState().addLayer(kind);
      const layer = useProjectStore
        .getState()
        .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
      expect(layer.keyframes.map((keyframe) => keyframe.frame)).toEqual([0]);
      expect(layer.animationTracks.opacity).toBeUndefined();
      for (const { frame } of computeKeyframeFrames(
        useProjectStore.getState().project.compositions[0]!,
      ))
        expect(getLayerTransformAtFrame(layer, frame).opacity).toBe(1);
    }
  });

  it('keeps independent keys scoped on a new five-second UI timeline', () => {
    useProjectStore.getState().newProject();
    useTimelineStore.getState().setAutoKeyframe(true);
    const first = useProjectStore.getState().addLayer('rectangle');
    const second = useProjectStore.getState().addLayer('rectangle');
    const before = structuredClone(
      useProjectStore.getState().project.compositions[0]!.layers[1]!.animationTracks,
    );
    useProjectStore.getState().updateLayerTransform(first, 7, { x: 500 });
    const composition = useProjectStore.getState().project.compositions[0]!;
    expect(computeKeyframeFrames(composition).map((entry) => entry.frame)).toEqual([0, 13, 125]);
    expect(
      composition.layers
        .find((layer) => layer.id === first)!
        .animationTracks.x!.find((key) => key.frame === 7)?.value,
    ).toBe(500);
    expect(composition.layers.find((layer) => layer.id === second)!.animationTracks).toEqual(
      before,
    );
  });

  it('keeps initial frame-zero placement static across lifecycle markers without authored keys', () => {
    useTimelineStore.getState().setAutoKeyframe(false);
    const layerId = useProjectStore.getState().addLayer('rectangle');
    useProjectStore.getState().setLayerLoop(layerId, { durationFrames: 10 });
    useProjectStore.getState().setLayerLoopPropertyTrack(layerId, 'x', [
      { id: 'loop-start', frame: 0, value: 100, easing: 'linear' },
      { id: 'loop-end', frame: 10, value: 140, easing: 'linear' },
    ]);

    useProjectStore.getState().updateLayerTransform(layerId, 0, {
      x: 420,
      y: 210,
      width: 360,
      height: 360,
    });

    const composition = useProjectStore.getState().project.compositions[0]!;
    const layer = composition.layers.find((candidate) => candidate.id === layerId)!;
    const lifecycleFrames = computeKeyframeFrames(composition).map(({ frame }) => frame);
    for (const frame of lifecycleFrames) {
      expect(getLayerTransformAtFrame(layer, frame)).toMatchObject({
        x: 420,
        y: 210,
        width: 360,
        height: 360,
      });
    }
    expect(layer.animationTracks).toEqual({});
    expect(layer.keyframes.map((key) => key.frame)).toEqual([0]);
    expect(layer.loop?.tracks.x?.map((keyframe) => keyframe.value)).toEqual([420, 460]);
  });

  it('keeps deliberate and nonzero transform edits frame-scoped', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');

    useProjectStore.getState().updateLayerTransform(layerId, 12, { x: 500 });
    useProjectStore.getState().updateLayerTransform(layerId, 0, { x: 40 });
    useTimelineStore.getState().setAutoKeyframe(false);
    useProjectStore.getState().updateLayerTransform(layerId, 0, { y: 210 });
    useTimelineStore.getState().setAutoKeyframe(true);
    useProjectStore.getState().updateLayerTransform(layerId, 7, { y: 777 });

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks.x?.map(({ frame, value }) => ({ frame, value }))).toEqual([
      { frame: 0, value: 40 },
      { frame: 12, value: 500 },
    ]);
    expect(layer.animationTracks.y?.find((keyframe) => keyframe.frame === 7)?.value).toBe(777);
    expect(layer.animationTracks.y?.map(({ frame, value }) => ({ frame, value }))).toEqual([
      { frame: 0, value: 210 },
      { frame: 7, value: 777 },
    ]);
    expect(getLayerTransformAtFrame(layer, 24)).toMatchObject({ x: 500, y: 777 });
  });

  it('keeps descendants aligned when a static parent is placed at frame zero', () => {
    const parentId = useProjectStore.getState().addLayer('rectangle');
    const childId = useProjectStore.getState().addLayer('text');
    useProjectStore.getState().setLayerParent(childId, parentId);
    useProjectStore.getState().updateLayerTransform(childId, 6, { x: 150 });
    useProjectStore.getState().setLayerLoop(childId, { durationFrames: 10 });
    useProjectStore.getState().setLayerLoopPropertyTrack(childId, 'x', [
      { id: 'loop-start', frame: 0, value: 100, easing: 'linear' },
      { id: 'loop-end', frame: 10, value: 140, easing: 'linear' },
    ]);
    const childBefore = structuredClone(
      useProjectStore
        .getState()
        .project.compositions[0]!.layers.find((candidate) => candidate.id === childId)!,
    );

    useTimelineStore.getState().setAutoKeyframe(false);
    useProjectStore.getState().updateLayerTransform(parentId, 0, { x: 180, y: 260 });

    const composition = useProjectStore.getState().project.compositions[0]!;
    const parent = composition.layers.find((candidate) => candidate.id === parentId)!;
    const child = composition.layers.find((candidate) => candidate.id === childId)!;
    for (const { frame } of computeKeyframeFrames(composition)) {
      expect(getLayerTransformAtFrame(parent, frame)).toMatchObject({ x: 180, y: 260 });
      expect(getLayerTransformAtFrame(child, frame)).toMatchObject({
        x: getLayerTransformAtFrame(childBefore, frame).x + 80,
        y: 260,
      });
    }
    expect(child.animationTracks.x?.find((keyframe) => keyframe.frame === 6)?.value).toBe(230);
    expect(child.loop?.tracks.x?.map((keyframe) => keyframe.value)).toEqual([180, 220]);
  });

  it('adds and edits a key without changing any other layer track', () => {
    const firstId = useProjectStore.getState().addLayer('rectangle');
    const secondId = useProjectStore.getState().addLayer('rectangle');
    const before = useProjectStore.getState();
    const compositionBefore = before.project.compositions[0]!;
    const secondFramesBefore = compositionBefore.layers
      .find((layer) => layer.id === secondId)!
      .keyframes.map((keyframe) => keyframe.frame);

    const keyframeId = useProjectStore.getState().addLayerKeyframe(firstId, 7);
    useProjectStore.getState().updateLayerTransform(firstId, 7, { x: 777 });

    const composition = useProjectStore.getState().project.compositions[0]!;
    const first = composition.layers.find((layer) => layer.id === firstId)!;
    const second = composition.layers.find((layer) => layer.id === secondId)!;
    expect(first.keyframes.find((keyframe) => keyframe.id === keyframeId)?.transform.x).toBe(777);
    expect(first.keyframes.find((keyframe) => keyframe.id === keyframeId)?.easing).toBe('linear');
    expect(first.animationTracks.x?.find((keyframe) => keyframe.frame === 7)?.easing).toBe(
      'linear',
    );
    expect(getLayerTransformAtFrame(first, 7).x).toBe(777);
    expect(second.keyframes.map((keyframe) => keyframe.frame)).toEqual(secondFramesBefore);
  });

  it('captures the displayed source frame and restores automatic playback when the key is removed', () => {
    const store = useProjectStore.getState();
    const layerId = store.addLayer('image-sequence');
    const composition = () => useProjectStore.getState().project.compositions[0]!;
    const layer = () => composition().layers.find((candidate) => candidate.id === layerId)!;
    store.updateLayerElement(layerId, {
      frames: ['one.png', 'two.png', 'three.png', 'four.png', 'five.png'],
      fps: composition().frameRate / 2,
      loop: false,
    });
    store.setImageSequenceStartFrame(layerId, 4.2);
    store.addLayerKeyframe(layerId, 0);
    expect(layer().animationTracks.sourceFrame).toBeUndefined();

    const keyId = store.addLayerPropertyKeyframe(layerId, 'sourceFrame', 8);
    expect(layer().animationTracks.sourceFrame).toMatchObject([{ id: keyId, frame: 8, value: 3 }]);
    store.updateLayerPropertyKeyframeValue(layerId, 'sourceFrame', keyId, 4.6);
    expect(layer().animationTracks.sourceFrame?.[0]?.value).toBe(5);
    store.setImageSequenceStartFrame(layerId, 10);
    expect(layer().element).toMatchObject({ startFrame: 4 });

    store.setLayerLoop(layerId, { durationFrames: 10 });
    store.setLayerLoopPropertyTrack(layerId, 'sourceFrame', [
      { id: 'seq-loop', frame: 0, easing: 'linear', value: 2 },
    ]);
    expect(layer().loop?.tracks.sourceFrame).toBeUndefined();

    store.removeLayerPropertyKeyframe(layerId, 'sourceFrame', keyId);
    expect(layer().animationTracks.sourceFrame).toBeUndefined();
    store.setImageSequenceStartFrame(layerId, 10);
    expect(layer().element).toMatchObject({ startFrame: 10 });
    store.setImageSequenceStartFrame(layerId, -1);
    expect(layer().element).not.toHaveProperty('startFrame');
  });

  it('keeps easing isolated to one key on one layer', () => {
    const firstId = useProjectStore.getState().addLayer('rectangle');
    const secondId = useProjectStore.getState().addLayer('rectangle');
    useProjectStore.getState().addLayerKeyframe(firstId, 12);
    useProjectStore.getState().addLayerKeyframe(secondId, 12);
    const compositionBefore = useProjectStore.getState().project.compositions[0]!;
    const firstLayerBefore = compositionBefore.layers.find((layer) => layer.id === firstId)!;
    const secondLayerBefore = compositionBefore.layers.find((layer) => layer.id === secondId)!;
    const firstTargetKey = firstLayerBefore.keyframes.find((keyframe) => keyframe.frame === 12)!;
    const firstOtherKey = firstLayerBefore.keyframes.find((keyframe) => keyframe.frame !== 12)!;
    const secondTargetKey = secondLayerBefore.keyframes.find((keyframe) => keyframe.frame === 12)!;
    const originalFirstOtherEasing = firstOtherKey.easing;
    const originalSecondEasing = secondTargetKey.easing;

    useProjectStore.getState().updateLayerKeyframeEasing(firstId, firstTargetKey.id, 'sine-out');

    const compositionAfter = useProjectStore.getState().project.compositions[0]!;
    const firstLayerAfter = compositionAfter.layers.find((layer) => layer.id === firstId)!;
    const secondLayerAfter = compositionAfter.layers.find((layer) => layer.id === secondId)!;
    expect(
      firstLayerAfter.keyframes.find((keyframe) => keyframe.id === firstTargetKey.id)?.easing,
    ).toBe('sine-out');
    expect(
      firstLayerAfter.keyframes.find((keyframe) => keyframe.id === firstOtherKey.id)?.easing,
    ).toBe(originalFirstOtherEasing);
    expect(
      secondLayerAfter.keyframes.find((keyframe) => keyframe.id === secondTargetKey.id)?.easing,
    ).toBe(originalSecondEasing);
  });

  it('moves a key freely while preventing two keys on the same layer frame', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const keyframeId = useProjectStore.getState().addLayerKeyframe(layerId, 5);
    useProjectStore.getState().addLayerKeyframe(layerId, 12);
    useProjectStore.getState().moveLayerKeyframe(layerId, keyframeId, 8);
    let layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.keyframes.find((keyframe) => keyframe.id === keyframeId)?.frame).toBe(8);

    useProjectStore.getState().moveLayerKeyframe(layerId, keyframeId, 12);
    layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.keyframes.find((keyframe) => keyframe.id === keyframeId)?.frame).toBe(8);
  });

  it('moves selected aggregate keys together and stops before an unselected key', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const firstId = useProjectStore.getState().addLayerKeyframe(layerId, 4);
    const secondId = useProjectStore.getState().addLayerKeyframe(layerId, 8);
    useProjectStore.getState().addLayerKeyframe(layerId, 12);

    const applied = useProjectStore.getState().moveTimelineKeyframesTogether(
      [firstId, secondId].map((keyframeId) => ({
        layerId,
        property: null,
        keyframeId,
      })),
      10,
    );

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(applied).toBe(3);
    expect(
      [firstId, secondId].map(
        (keyframeId) => layer.keyframes.find((keyframe) => keyframe.id === keyframeId)?.frame,
      ),
    ).toEqual([7, 11]);
    expect(layer.animationTracks.x?.some((keyframe) => keyframe.frame === 7)).toBe(true);
    expect(layer.animationTracks.x?.some((keyframe) => keyframe.frame === 11)).toBe(true);
  });

  it('moves selected property keys together without changing their spacing', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const firstId = useProjectStore.getState().addLayerPropertyKeyframe(layerId, 'x', 4);
    const secondId = useProjectStore.getState().addLayerPropertyKeyframe(layerId, 'x', 8);

    const applied = useProjectStore.getState().moveTimelineKeyframesTogether(
      [firstId, secondId].map((keyframeId) => ({
        layerId,
        property: 'x' as const,
        keyframeId,
      })),
      2,
    );

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(applied).toBe(2);
    expect(
      [firstId, secondId].map(
        (keyframeId) =>
          layer.animationTracks.x?.find((keyframe) => keyframe.id === keyframeId)?.frame,
      ),
    ).toEqual([6, 10]);
  });

  it('moves selected keys from different layers and property rows by one shared delta', () => {
    const firstLayerId = useProjectStore.getState().addLayer('rectangle');
    const secondLayerId = useProjectStore.getState().addLayer('rectangle');
    const firstKeyId = useProjectStore.getState().addLayerPropertyKeyframe(firstLayerId, 'x', 4);
    const secondKeyId = useProjectStore
      .getState()
      .addLayerPropertyKeyframe(secondLayerId, 'opacity', 7);

    const applied = useProjectStore.getState().moveTimelineKeyframesTogether(
      [
        { layerId: firstLayerId, property: 'x', keyframeId: firstKeyId },
        { layerId: secondLayerId, property: 'opacity', keyframeId: secondKeyId },
      ],
      3,
    );

    const composition = useProjectStore.getState().project.compositions[0]!;
    const firstLayer = composition.layers.find((layer) => layer.id === firstLayerId)!;
    const secondLayer = composition.layers.find((layer) => layer.id === secondLayerId)!;
    expect(applied).toBe(3);
    expect(firstLayer.animationTracks.x?.find((key) => key.id === firstKeyId)?.frame).toBe(7);
    expect(secondLayer.animationTracks.opacity?.find((key) => key.id === secondKeyId)?.frame).toBe(
      10,
    );
  });

  it('publishes transient transform values without committing project data', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const layerBefore = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    const authoredX = getLayerTransformAtFrame(layerBefore, 12).x;

    useSelectionStore.getState().select(layerId);
    useSelectionStore.getState().setLiveTransform(layerId, { x: 654, rotation: 23 });
    expect(useSelectionStore.getState().liveTransform).toEqual({
      layerId,
      patch: { x: 654, rotation: 23 },
    });

    const layerDuring = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(getLayerTransformAtFrame(layerDuring, 12).x).toBe(authoredX);
    useSelectionStore.getState().clearLiveTransform();
    expect(useSelectionStore.getState().liveTransform).toBeNull();
  });

  it('snaps authored pixel geometry without rounding continuous properties', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    useProjectStore.getState().updateLayerTransform(layerId, 7, {
      x: 119.596,
      y: -20.51,
      width: 400.49,
      height: 120.5,
      rotation: 12.345,
      opacity: 0.555,
    });

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    const keyframe = layer.keyframes.find((candidate) => candidate.frame === 7)!;
    expect(keyframe.transform).toMatchObject({
      x: 120,
      y: -21,
      width: 400,
      height: 121,
      rotation: 12.345,
      opacity: 0.555,
    });
  });

  it('keys only the edited property at an independently chosen frame', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');

    useProjectStore.getState().updateLayerTransform(layerId, 7, { x: 640 });

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks.x?.some((keyframe) => keyframe.frame === 7)).toBe(true);
    expect(layer.animationTracks.y).toBeUndefined();
    expect(getLayerTransformAtFrame(layer, 7).x).toBe(640);
  });

  it('animates effect values independently from transform tracks', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');

    useProjectStore.getState().updateLayerEffects(layerId, 9, { blur: 14 });

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks.blur?.find((keyframe) => keyframe.frame === 9)?.value).toBe(14);
    expect(layer.animationTracks.x).toBeUndefined();
  });

  it('authors an independent gradient-stop key when its Inspector value changes', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    const fill = {
      type: 'linear' as const,
      angle: 90,
      stops: [
        { offset: 0, color: '#ffffff', opacity: 0 },
        { offset: 0.2, color: '#ffffff', opacity: 1 },
        { offset: 0.4, color: '#ffffff', opacity: 0 },
      ],
    };
    useProjectStore.getState().updateLayerElement(layerId, { fill });
    useProjectStore.getState().updateLayerPaint(layerId, 6, {
      ...fill,
      stops: fill.stops.map((stop, index) => (index === 1 ? { ...stop, offset: 0.8 } : stop)),
    });

    const layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks['fill.stops[1].offset']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ frame: 0, value: 0.2 }),
        expect.objectContaining({ frame: 6, value: 0.8 }),
      ]),
    );
    expect(layer.animationTracks.x).toBeUndefined();
  });

  it('keeps retiming collision-free and reversible', () => {
    const layerId = useProjectStore.getState().addLayer('rectangle');
    useProjectStore.getState().addLayerPropertyKeyframe(layerId, 'x', 1);
    useProjectStore.getState().addLayerPropertyKeyframe(layerId, 'x', 2);
    let layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    const beforeCollision = layer.animationTracks.x!.map((keyframe) => keyframe.frame);

    useProjectStore.getState().scaleLayerPropertyTrack(layerId, 'x', 0.1);
    layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks.x!.map((keyframe) => keyframe.frame)).toEqual(beforeCollision);

    const valuesBeforeReverse = layer.animationTracks.x!.map((keyframe) => keyframe.value);
    useProjectStore.getState().reverseLayerPropertyTrack(layerId, 'x');
    layer = useProjectStore
      .getState()
      .project.compositions[0]!.layers.find((candidate) => candidate.id === layerId)!;
    expect(layer.animationTracks.x!.map((keyframe) => keyframe.value)).toEqual(
      [...valuesBeforeReverse].reverse(),
    );
  });
});
