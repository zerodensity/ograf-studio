import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import type { AnimatableLayerProperty } from '@ograf-editor/scene-model';
import { useEditorWindow } from '../layout/EditorWindow';
import type { SelectedLayerKeyframe } from '../state/selectionStore';
import { isTimelineKeyDrag } from './timelinePointerIntent';

interface Point {
  x: number;
  y: number;
}

interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MarqueeGesture {
  content: HTMLDivElement;
  capture: Element;
  pointerId: number;
  origin: Point;
  dragOrigin: Point;
  dragged: boolean;
  additive: boolean;
  click?: () => void;
}

function timelineMarqueeRect(origin: Point, end: Point): MarqueeRect {
  return {
    left: Math.min(origin.x, end.x),
    top: Math.min(origin.y, end.y),
    width: Math.abs(origin.x - end.x),
    height: Math.abs(origin.y - end.y),
  };
}

function timelineKeysInRect(content: HTMLDivElement, rect: MarqueeRect) {
  const origin = content.getBoundingClientRect();
  const hits: SelectedLayerKeyframe[] = [];
  let primaryElement: HTMLElement | undefined;
  for (const dot of content.querySelectorAll<HTMLElement>('[data-marquee-key]')) {
    const bounds = dot.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2 - origin.left;
    const y = bounds.top + bounds.height / 2 - origin.top;
    if (
      x >= rect.left &&
      x <= rect.left + rect.width &&
      y >= rect.top &&
      y <= rect.top + rect.height
    ) {
      hits.push({
        layerId: dot.dataset.marqueeLayer!,
        keyframeId: dot.dataset.marqueeKey!,
        property: (dot.dataset.marqueeProperty as AnimatableLayerProperty | undefined) ?? null,
      });
      primaryElement = dot;
    }
  }
  return { hits, primaryElement };
}

export function useTimelineKeyMarquee(
  contentRef: RefObject<HTMLDivElement | null>,
  tracksRef: RefObject<HTMLDivElement | null>,
  rulerRef: RefObject<HTMLDivElement | null>,
  onSelect: (
    hits: SelectedLayerKeyframe[],
    additive: boolean,
    primaryElement?: HTMLElement,
  ) => void,
) {
  const { window } = useEditorWindow();
  const gesture = useRef<MarqueeGesture | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const cancel = useCallback(() => {
    const active = gesture.current;
    if (!active) return;
    gesture.current = null;
    if (active.capture.hasPointerCapture(active.pointerId)) {
      active.capture.releasePointerCapture(active.pointerId);
    }
    const overlay = overlayRef.current;
    if (overlay) overlay.hidden = true;
  }, []);
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [window, cancel]);

  const contentPoint = (event: PointerEvent, content: HTMLDivElement): Point => {
    const origin = content.getBoundingClientRect();
    const tracks = tracksRef.current!;
    const viewport = tracks.getBoundingClientRect();
    const left = viewport.left + tracks.clientLeft;
    const bottom = viewport.top + tracks.clientTop + tracks.clientHeight;
    const top = Math.min(bottom, rulerRef.current?.getBoundingClientRect().bottom ?? viewport.top);
    return {
      x: Math.max(left, Math.min(event.clientX, left + tracks.clientWidth)) - origin.left,
      y: Math.max(top, Math.min(event.clientY, bottom)) - origin.top,
    };
  };

  const start = (event: PointerEvent, click?: () => void) => {
    const content = contentRef.current;
    if (event.button !== 0 || !event.isPrimary || !content || !tracksRef.current || gesture.current)
      return;
    event.stopPropagation();
    event.preventDefault();
    gesture.current = {
      content,
      capture: event.currentTarget,
      pointerId: event.pointerId,
      origin: contentPoint(event, content),
      dragOrigin: { x: event.clientX, y: event.clientY },
      dragged: false,
      additive: event.ctrlKey || event.metaKey,
      click,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const move = (event: PointerEvent) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (
      !active.dragged &&
      (isTimelineKeyDrag(active.dragOrigin.x, event.clientX) ||
        isTimelineKeyDrag(active.dragOrigin.y, event.clientY))
    ) {
      active.dragged = true;
      // Keep normal row double-clicks intact, then route a box drag to the content.
      active.capture = active.content;
      active.capture.setPointerCapture(event.pointerId);
    }
    const overlay = overlayRef.current;
    if (!active.dragged || !overlay) return;
    const { left, top, width, height } = timelineMarqueeRect(
      active.origin,
      contentPoint(event, active.content),
    );
    // Resize the box without rendering every timeline row on pointer movement.
    overlay.style.left = `${left}px`;
    overlay.style.top = `${top}px`;
    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    overlay.hidden = false;
  };

  const finish = (event: PointerEvent) => {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (active.dragged) {
      const finalRect = timelineMarqueeRect(active.origin, contentPoint(event, active.content));
      const { hits, primaryElement } = timelineKeysInRect(active.content, finalRect);
      cancel();
      onSelect(hits, active.additive, primaryElement);
    } else {
      cancel();
      if (!active.additive) {
        if (active.click) active.click();
        else onSelect([], false);
      }
    }
  };
  const cancelPointer = (event: PointerEvent) => {
    const active = gesture.current;
    if (active?.pointerId === event.pointerId && active.capture === event.target) cancel();
  };
  return { overlayRef, start, move, finish, cancel, cancelPointer };
}
