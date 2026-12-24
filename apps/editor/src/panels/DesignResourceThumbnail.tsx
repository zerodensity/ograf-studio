import { memo, useEffect, useRef, useState } from 'react';
import {
  hasElementMediaPaint,
  hasElementShaderPaint,
  type ComponentDefinition,
  type Composition,
} from '@ograf-editor/scene-model';
import { useEditorWindow } from '../layout/EditorWindow';
import { captureAgentPng } from '../state/agentCapture';
import { createPreviewThumbnailQueue } from '../state/previewThumbnailQueue';
import { useProjectStore } from '../state/projectStore';
import { previewComposition } from './componentPreviewComposition';

// The immutable source is shared across placements. Never cache the host project with it.
const thumbnails = createPreviewThumbnailQueue<string>();

// Raster fallbacks can span the whole artboard even for a small lower third.
// Scan only the downscaled PNG, once per source, and never alter placement bounds.
async function trimThumbnail(url: string, width: number, height: number) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return url;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, width, height);
  let left = width,
    top = height,
    right = -1,
    bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixels.data[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
  }
  if (right < 0) throw new Error('No visible pixels in the design preview.');
  if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return url;
  canvas.width = right - left + 1;
  canvas.height = bottom - top + 1;
  context.putImageData(pixels, -left, -top);
  return canvas.toDataURL('image/png');
}

async function captureDesign(component: ComponentDefinition, compositionId: string) {
  const project = useProjectStore.getState().project;
  const host = project.compositions.find((item) => item.id === compositionId);
  if (!host) throw new Error('The source composition is no longer open.');

  // Only render the static shapes, text and raster fallbacks prepared by the importers.
  for (const { element, effects, bindings, visualRules } of component.layers) {
    if (
      bindings.length ||
      visualRules?.length ||
      effects.stack?.length ||
      hasElementMediaPaint(element) ||
      hasElementShaderPaint(element)
    )
      throw new Error('Dynamic design content is not rendered in thumbnails.');
    if (element.type === 'image' && element.src?.startsWith('data:image/png;base64,')) continue;
    if (!['rectangle', 'ellipse', 'path', 'text'].includes(element.type))
      throw new Error('This design contains content that cannot be previewed.');
  }
  const isolated = previewComposition(host, component, 0);
  isolated.assets = (component.resources ?? []).filter((asset) => asset.kind === 'font');
  isolated.patterns = [];
  isolated.mediaCues = [];
  isolated.dataConnections = [];
  const result = await captureAgentPng({
    target: 'composition',
    project: { ...project, mainCompositionId: isolated.id, compositions: [isolated] },
    compositionId: isolated.id,
    frame: 0,
    maxDimension: 96,
    matte: 'transparent',
  });
  return trimThumbnail(`data:image/png;base64,${result.data}`, result.width, result.height);
}

export const DesignResourceThumbnail = memo(
  function DesignResourceThumbnail({
    composition,
    component,
  }: {
    composition: Composition;
    component: ComponentDefinition;
  }) {
    const { window: owner } = useEditorWindow();
    const compositionId = composition.id;
    const item = useRef<HTMLSpanElement>(null);
    const [preview, setPreview] = useState<{ source: ComponentDefinition; url: string | null }>();
    useEffect(() => {
      const node = item.current;
      if (!node) return;
      let live = true;
      let release: (() => void) | undefined;
      const request = () => {
        if (!live || release) return;
        const lease = thumbnails.acquire(component, () => captureDesign(component, compositionId));
        release = lease.release;
        void lease.result.then(
          (url) => {
            if (live && url) setPreview({ source: component, url });
          },
          () => {
            if (live) setPreview({ source: component, url: null });
          },
        );
      };
      const observer = owner.IntersectionObserver
        ? new owner.IntersectionObserver((entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              observer?.disconnect();
              request();
            }
          })
        : null;
      if (observer) observer.observe(node);
      else request();
      return () => {
        live = false;
        observer?.disconnect();
        release?.();
      };
    }, [component, compositionId, owner]);

    const url = preview?.source === component ? preview.url : undefined;
    return url ? (
      <img
        className="resources-asset-thumb resources-design-thumb"
        src={url}
        alt=""
        draggable={false}
      />
    ) : (
      <span
        ref={item}
        className="resources-tree-item-icon resources-design-thumb"
        title={url === null ? 'Design preview unavailable' : undefined}
      >
        {url === null ? '—' : '…'}
      </span>
    );
  },
  (before, after) =>
    before.component === after.component && before.composition.id === after.composition.id,
);
