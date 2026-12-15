import {
  createMediaPaint,
  getElementMediaPaint,
  isMediaPaint,
  liveInputError,
  type LiveInputSource,
  type LiveInputType,
  walkElementContents,
  type Composition,
  type Layer,
} from '@ograf-editor/scene-model';
import { useProjectStore } from './projectStore';
import { useTimelineStore } from './timelineStore';
import { runDiscreteHistoryStep } from './historyStore';

/** Suggest only compatible names. The same tag can have two independent routes. */
export function liveMediaInputNames(composition: Composition, type?: LiveInputType): string[] {
  const matches = (source: LiveInputSource) => !type || source.inputType === type;
  const paints = [
    composition.backgroundPaint,
    ...composition.layers.flatMap((layer) =>
      walkElementContents(layer.element).map(getElementMediaPaint),
    ),
  ];
  return [
    ...new Set([
      ...paints.flatMap((paint) =>
        isMediaPaint(paint) && paint.source.kind === 'live' && matches(paint.source)
          ? [paint.source.tag]
          : [],
      ),
      ...composition.mediaCues.flatMap((cue) =>
        cue.sources.flatMap((source) =>
          source.kind === 'live' && matches(source) ? [source.tag] : [],
        ),
      ),
    ]),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export function canUseLiveMediaInput(layer: Layer | undefined): layer is Layer {
  return (
    !!layer &&
    !layer.isLocked &&
    [
      'rectangle',
      'ellipse',
      'path',
      'pattern',
      'text',
      'image',
      'image-sequence',
      'chart',
      'lottie',
    ].includes(layer.element.type)
  );
}

export function validLiveMediaInputName(tag: string, inputType: LiveInputType = 'nodos'): boolean {
  return !liveInputError({ kind: 'live', tag, inputType });
}

/** Changing routes keeps the target's fallback and cue metadata, but not an old label. */
export function replaceLiveBinding<T extends LiveInputSource>(
  previous: T,
  input: LiveInputSource,
): T {
  const next = { ...previous, tag: input.tag, inputType: input.inputType };
  if (input.inputType === 'other' && input.studioLabel) next.studioLabel = input.studioLabel;
  else delete next.studioLabel;
  return next;
}

export function sameLiveBinding(
  current: LiveInputSource | undefined,
  next: LiveInputSource,
): boolean {
  return (
    !!current &&
    current.inputType === next.inputType &&
    current.tag === next.tag &&
    current.studioLabel === next.studioLabel
  );
}

/** Both Use input here and webcam preview commit the selected object's own fill. */
export function routeLiveMediaInputToLayer(
  layerId: string,
  tag: string,
  inputType: LiveInputType = 'nodos',
  studioLabel?: string,
): boolean {
  const input: LiveInputSource = {
    kind: 'live',
    tag: inputType === 'other' ? tag.trim() : tag,
    inputType,
    ...(inputType === 'other' && studioLabel?.trim() ? { studioLabel: studioLabel.trim() } : {}),
  };
  if (liveInputError(input)) return false;
  const state = useProjectStore.getState();
  const composition = state.project.compositions.find(
    (item) => item.id === state.activeCompositionId,
  );
  const layer = composition?.layers.find((item) => item.id === layerId);
  if (!canUseLiveMediaInput(layer)) return false;
  const previous = getElementMediaPaint(layer.element);
  const previousLive = previous?.source.kind === 'live' ? previous.source : undefined;
  if (sameLiveBinding(previousLive, input)) return true;
  const paint = createMediaPaint({
    ...previous,
    source: previousLive ? replaceLiveBinding(previousLive, input) : input,
  });
  runDiscreteHistoryStep(
    () => state.updateLayerPaint(layerId, useTimelineStore.getState().currentFrame, paint),
    'Use live input',
  );
  const current = useProjectStore
    .getState()
    .project.compositions.find((item) => item.id === state.activeCompositionId)
    ?.layers.find((item) => item.id === layerId);
  const applied = current ? getElementMediaPaint(current.element) : undefined;
  return applied?.source.kind === 'live' && sameLiveBinding(applied.source, input);
}
