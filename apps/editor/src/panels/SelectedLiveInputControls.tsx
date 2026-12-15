import { getElementMediaPaint } from '@ograf-editor/scene-model';
import { LiveInputControls } from '../components/LiveInputControls';
import { useActiveComposition } from '../state/projectStore';
import { useSelectionStore } from '../state/selectionStore';
import {
  canUseLiveMediaInput,
  liveMediaInputNames,
  routeLiveMediaInputToLayer,
} from '../state/liveMediaInputs';

/** The selection is the destination for both input routing and webcam preview. */
export function SelectedLiveInputControls() {
  const composition = useActiveComposition();
  const selectedIds = useSelectionStore((state) => state.selectedLayerIds);
  const selected =
    selectedIds.length === 1
      ? composition.layers.find((layer) => layer.id === selectedIds[0])
      : undefined;
  const target = canUseLiveMediaInput(selected) ? selected : undefined;
  const paint = target ? getElementMediaPaint(target.element) : undefined;
  return (
    <LiveInputControls
      key={target?.id}
      inputNames={liveMediaInputNames(composition, 'other')}
      {...(paint?.source.kind === 'live' ? { current: paint.source } : {})}
      {...(target ? { destination: target.name } : {})}
      disabled={!target}
      onUse={(input) =>
        !!target &&
        routeLiveMediaInputToLayer(target.id, input.tag, input.inputType, input.studioLabel)
      }
    />
  );
}
