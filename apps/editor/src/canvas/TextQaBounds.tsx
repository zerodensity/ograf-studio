import { useSelectionStore } from '../state/selectionStore';
import { useTimelineStore } from '../state/timelineStore';
import { useTextQaOverlay } from '../state/textQaOverlay';

export function TextQaBounds({ compositionId, zoom }: { compositionId: string; zoom: number }) {
  const sample = useTextQaOverlay((state) => state.sample);
  const active = useSelectionStore((state) => state.selectedLayerId);
  const atSample = useTimelineStore((state) => sample?.frame === Math.round(state.currentFrame));
  if (!sample || sample.compositionId !== compositionId || active !== sample.layerId || !atSample)
    return null;
  return (
    <div
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2 }}
    >
      {(
        [
          ['layoutBounds', '#60afff'],
          ['inkBounds', '#ffc14a'],
          ['visibleBounds', '#38da91'],
        ] as const
      ).map(([name, color]) => {
        const bounds = sample[name];
        if (!bounds) return null;
        return (
          <div
            key={name}
            style={{
              position: 'absolute',
              left: bounds.x,
              top: bounds.y,
              width: bounds.width,
              height: bounds.height,
              outline: `${1.5 / zoom}px ${name === 'inkBounds' ? 'dashed' : 'solid'} ${color}`,
            }}
          />
        );
      })}
    </div>
  );
}
