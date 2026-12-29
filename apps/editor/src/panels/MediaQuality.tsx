import { memo, useMemo, useSyncExternalStore } from 'react';
import type { MediaPaintQuality } from '@ograf-editor/scene-model';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { useEditorPreviewSourceStore } from '../state/editorPreviewSourceStore';
import { mediaQualityRoot, mediaQualityStore, qualityNotes } from './mediaQualityDiagnostics';
import './MediaQuality.css';

function dimensions(size: { width: number; height: number }) {
  return `${Math.ceil(size.width)} × ${Math.ceil(size.height)}`;
}

export const MediaQuality = memo(function MediaQuality({
  projectId,
  compositionId,
  layerId,
}: {
  projectId: string;
  compositionId: string;
  layerId: string;
}) {
  const root = useEditorPreviewSourceStore(({ source }) =>
    mediaQualityRoot(source, projectId, compositionId),
  );
  const store = useMemo(() => mediaQualityStore(root, layerId), [root, layerId]);
  const quality = useSyncExternalStore(store.subscribe, store.read, store.read);
  return <MediaQualityReadout quality={quality} />;
});

const sourceLabels = {
  clip: 'Video source',
  live: 'Live source',
  fallback: 'Fallback image',
  unavailable: 'Source',
};

export function MediaQualityReadout({ quality }: { quality: MediaPaintQuality | undefined }) {
  const { source, sourceCrop } = quality ?? {};
  const cropped =
    source &&
    sourceCrop &&
    (source.width !== sourceCrop.width || source.height !== sourceCrop.height);
  const notes = qualityNotes(quality);
  return (
    <CollapsibleSection
      sectionId="properties.media-quality"
      ariaLabel="Media quality"
      title={
        <>
          Media quality
          {notes.length > 0 && <span className="media-quality-warning"> · Check resolution</span>}
        </>
      }
    >
      <div className="media-quality" data-property-filter-row>
        {quality && (
          <dl data-property-help="Media resolution in output pixels">
            <dt>{sourceLabels[quality.sourceKind]}</dt>
            <dd>{source ? dimensions(source) : 'Unavailable'}</dd>
            {cropped && (
              <>
                <dt>Source crop</dt>
                <dd>{dimensions(sourceCrop)}</dd>
              </>
            )}
            <dt>Backing canvas</dt>
            <dd>{dimensions(quality.backing)}</dd>
            <dt title="Current layer in output pixels before clipping, independent of editor zoom">
              Display
            </dt>
            <dd>{dimensions(quality.display)}</dd>
          </dl>
        )}
        {notes.map((note) => (
          <p className="media-quality-warning" key={note}>
            {note}
          </p>
        ))}
      </div>
    </CollapsibleSection>
  );
}
