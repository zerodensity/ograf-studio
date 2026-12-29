import { readMediaPaintQuality, subscribeMediaPaintQuality } from '@ograf-editor/ograf-runtime';
import {
  hasElementMediaPaint,
  type BroadcastQaIssue,
  type Composition,
  type MediaPaintQuality,
} from '@ograf-editor/scene-model';
import {
  useEditorPreviewSourceStore,
  type EditorPreviewSource,
} from '../state/editorPreviewSourceStore';

export function mediaQualityRoot(
  source: EditorPreviewSource | null,
  projectId: string,
  compositionId: string,
) {
  return source?.projectId === projectId && source.compositionId === compositionId
    ? source.root
    : null;
}

// The inspector can live in another window. Observe only layer mounts on the actual
// stage, not the frequently changing text, canvas attributes and descendants.
export function mediaQualityStore(root: HTMLElement | null, layerId: string) {
  let host: HTMLElement | null = null;
  return {
    read: () => (host ? readMediaPaintQuality(host) : undefined),
    subscribe(notify: () => void) {
      const stage = root?.querySelector<HTMLElement>('.canvas-stage-frame');
      if (!stage) return () => {};
      let unsubscribe: (() => void) | undefined;
      let observedLayer: HTMLElement | null = null;
      const connect = () => {
        const layer = stage.querySelector<HTMLElement>(
          `.layer-node[data-layer-id="${CSS.escape(layerId)}"]`,
        );
        if (observedLayer !== layer) {
          observer.disconnect();
          observer.observe(stage, { childList: true });
          if (layer) observer.observe(layer, { childList: true });
          observedLayer = layer;
        }
        const next = layer?.querySelector<HTMLElement>('.layer-content-host') ?? null;
        if (next === host) return;
        unsubscribe?.();
        host = next;
        unsubscribe = host ? subscribeMediaPaintQuality(host, notify) : undefined;
        notify();
      };
      const observer = new MutationObserver(connect);
      observer.observe(stage, { childList: true });
      connect();
      return () => {
        observer.disconnect();
        unsubscribe?.();
        host = null;
      };
    },
  };
}

export function qualityNotes(quality?: MediaPaintQuality) {
  if (!quality) return ['No measurement for this layer on the current editor canvas.'];
  const notes: string[] = [];
  if (quality.sourceKind === 'fallback')
    notes.push('Showing the fallback image. The live input is unmeasured.');
  if (!quality.source || quality.issues.includes('source-unavailable'))
    notes.push('No source frame available to measure.');
  if (quality.issues.includes('source-undersized')) {
    notes.push('Insufficient source detail. Use a larger source or crop less.');
  }
  if (quality.issues.includes('backing-limited')) {
    notes.push('Canvas resolution limit reached. Reduce the display size.');
  } else if (quality.issues.includes('backing-undersized')) {
    notes.push('The backing canvas is smaller than the displayed image.');
  }
  return notes;
}

/** Snapshot only the active composition at QA time. Hidden layers have no measurable source. */
export function editorMediaQaIssues(
  projectId: string,
  composition: Composition,
): BroadcastQaIssue[] {
  const layers = composition.layers.filter(
    (layer) => layer.isVisible && !layer.isGuide && hasElementMediaPaint(layer.element),
  );
  if (!layers.length) return [];
  const root = mediaQualityRoot(
    useEditorPreviewSourceStore.getState().source,
    projectId,
    composition.id,
  );
  const hosts = new Map(
    Array.from(
      root?.querySelectorAll<HTMLElement>('.layer-node[data-layer-id]') ?? [],
      (host) => [host.dataset.layerId, host] as const,
    ),
  );
  const issues: BroadcastQaIssue[] = [];
  for (const layer of layers) {
    const host = hosts.get(layer.id);
    const quality = host ? readMediaPaintQuality(host) : undefined;
    const notes = qualityNotes(quality);
    if (!notes.length) continue;
    issues.push({
      category: 'resources',
      severity: quality?.issues.some((issue) => issue !== 'source-unavailable')
        ? 'warning'
        : 'info',
      compositionId: composition.id,
      layerId: layer.id,
      message: `${layer.name} · ${notes.join(' ')}`,
    });
  }
  return issues;
}
