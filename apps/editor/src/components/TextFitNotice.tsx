import { useEffect, useState, type RefObject } from 'react';
import { useProjectStore } from '../state/projectStore';
import './TextFitNotice.css';

// Only Studio subscribes. The graphic itself never paints diagnostic text.
function overflowNames(root: HTMLElement) {
  const names = new Set<string>();
  const visit = (scope: ParentNode) => {
    for (const item of scope.querySelectorAll<HTMLElement>('[data-ograf-fit-overflow="true"]')) {
      const layer = item.closest<HTMLElement>(
        '[data-layer-id],[data-ograf-layer-id],[data-transition-layer-id]',
      );
      if (!layer || layer.closest('[hidden],[data-ograf-ticker-output-active="false"]')) continue;
      const id = layer.dataset.ografLayerId ?? layer.dataset.transitionLayerId;
      const source =
        id &&
        useProjectStore
          .getState()
          .project.compositions.flatMap((composition) => composition.layers)
          .find((candidate) => candidate.id === id);
      // Export descriptors may omit private layer names; don't expose the ticker fallback.
      const runtimeName = layer.dataset.ografLayerName;
      names.add(
        layer.dataset.layerName ||
          (source && source.name) ||
          layer.dataset.ografLayerKey ||
          (runtimeName && runtimeName !== 'Ticker' ? runtimeName : 'Text'),
      );
    }
    for (const node of scope.querySelectorAll<HTMLElement>('*')) {
      if (node.shadowRoot && !node.hidden) visit(node.shadowRoot);
    }
  };
  visit(root);
  return [...names].join(', ');
}

export function TextFitNotice({
  target,
  session,
}: {
  target: HTMLElement | RefObject<HTMLElement | null> | null;
  session?: unknown;
}) {
  const [layers, setLayers] = useState('');
  useEffect(() => {
    const root = target && 'current' in target ? target.current : target;
    const win = root?.ownerDocument.defaultView;
    if (!root || !win) {
      setLayers('');
      return;
    }
    let frame = 0;
    const refresh = () => {
      if (frame) return;
      frame = win.requestAnimationFrame(() => {
        frame = 0;
        setLayers(overflowNames(root));
      });
    };
    // Coalesce one data update affecting several layers, including mounted shadow roots.
    const changes = new win.MutationObserver(refresh);
    changes.observe(root, { childList: true });
    root.addEventListener('ograf-text-fit-status', refresh);
    refresh();
    return () => {
      changes.disconnect();
      root.removeEventListener('ograf-text-fit-status', refresh);
      if (frame) win.cancelAnimationFrame(frame);
    };
  }, [target, session]);
  if (!layers) return null;
  return (
    <div className="text-fit-notice" role="status" title={layers}>
      Text overflow · {layers}
    </div>
  );
}
