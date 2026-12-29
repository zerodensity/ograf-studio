import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Composition, LayerMove, LayerTreeItem } from '@ograf-editor/scene-model';
import {
  canAssignLayerParent,
  hierarchyDropIntent,
  layerScrollVelocity,
} from './layerListHierarchy';
import { isDomElement, isDomNode } from '../layout/EditorWindow';
import { canSetLayerGroupParent } from '../state/layerGroupParenting';

type DragSource = { items: LayerTreeItem[]; layerIds: ReadonlySet<string>; groupId?: string };
type Drop =
  | { id: ''; intent: 'root' }
  | { id: string; intent: 'parent'; source: LayerTreeItem }
  | { id: string; intent: 'before' | 'after' | 'inside'; target: LayerTreeItem };

export function useLayerListDrag(
  composition: Composition,
  move: (items: LayerTreeItem[], intent: LayerMove, target?: LayerTreeItem) => void,
  parent: (source: LayerTreeItem, parentId: string) => void,
) {
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<DragSource | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  // Native dragover repeats on the same row. Check the proposed parent graph
  // once per target until the composition changes. The store rechecks on drop.
  const hover = useRef<{
    composition: Composition;
    groupId: string;
    id: string;
    valid: boolean;
  } | null>(null);
  const end = () => {
    hover.current = null;
    setDrag(null);
    setDrop(null);
  };

  useEffect(() => {
    if (!drag) return;
    const body = list.current?.closest<HTMLElement>('.panel-body');
    const win = body?.ownerDocument.defaultView;
    if (!body || !win) return;
    // Native dragover is infrequent when the pointer rests on an edge.
    let velocity = 0,
      tick = 0,
      last = 0,
      remainder = 0;
    const scroll = (now: number) => {
      const delta = remainder + (velocity * Math.min(50, now - last)) / 1000;
      last = now;
      body.scrollTop += Math.trunc(delta);
      remainder = delta - Math.trunc(delta);
      tick = win.requestAnimationFrame(scroll);
    };
    const stop = () => {
      win.cancelAnimationFrame(tick);
      tick = 0;
      remainder = 0;
    };
    const track = (event: globalThis.DragEvent) => {
      const bounds = body.getBoundingClientRect();
      velocity =
        isDomNode(event.target) && body.contains(event.target)
          ? layerScrollVelocity(event.clientY, bounds.top, bounds.height)
          : 0;
      if (!velocity) stop();
      else if (!tick) {
        last = win.performance.now();
        tick = win.requestAnimationFrame(scroll);
      }
    };
    const leave = (event: globalThis.DragEvent) => {
      if (event.relatedTarget === null && event.target === win.document.documentElement) stop();
    };
    win.addEventListener('dragover', track, true);
    win.addEventListener('dragleave', leave, true);
    win.addEventListener('dragend', end);
    win.addEventListener('drop', end);
    win.addEventListener('blur', end);
    return () => {
      stop();
      win.removeEventListener('dragover', track, true);
      win.removeEventListener('dragleave', leave, true);
      win.removeEventListener('dragend', end);
      win.removeEventListener('drop', end);
      win.removeEventListener('blur', end);
    };
  }, [drag]);

  function destination(e: DragEvent): Drop | null {
    if (!drag || !isDomElement(e.target)) return null;
    const row = e.target.closest<HTMLElement>('li');
    if (!row || row.parentElement !== list.current) return null;
    if (row.dataset.rootDrop) return { id: '', intent: 'root' };
    const { groupId, layerId } = row.dataset;
    const id = groupId ?? layerId;
    if (!id || drag.layerIds.has(id) || drag.groupId === id) return null;
    const source = drag.items.length === 1 ? drag.items[0] : undefined;
    const bounds = row.getBoundingClientRect();
    const intent = hierarchyDropIntent(
      e.clientY,
      bounds.top,
      bounds.height,
      groupId ? 'group' : 'layer',
      drag.groupId ? 'group' : source ? 'layer' : 'selection',
    );
    if (intent === 'parent') {
      if (!source) return null;
      if ('groupId' in source) {
        const { groupId } = source;
        const last = hover.current;
        if (last?.composition !== composition || last.groupId !== groupId || last.id !== id) {
          hover.current = {
            composition,
            groupId,
            id,
            valid: canSetLayerGroupParent(composition, groupId, id),
          };
        }
        if (!hover.current?.valid) return null;
      } else if (!canAssignLayerParent(composition.layers, source.layerId, id)) return null;
      return { id, intent, source };
    }
    return { id, intent, target: groupId ? { groupId } : { layerId: id } };
  }

  return {
    drag,
    drop,
    start: (layerIds: string[], groupId?: string) => {
      const items = groupId ? [{ groupId }] : layerIds.map((layerId) => ({ layerId }));
      setDrag({ items, layerIds: new Set(layerIds), ...(groupId ? { groupId } : {}) });
    },
    listProps: {
      ref: list,
      onDragEnd: end,
      onDragOver: (event: DragEvent<HTMLUListElement>) => {
        if (!drag) return;
        event.preventDefault();
        const target = destination(event);
        event.dataTransfer.dropEffect = target ? 'move' : 'none';
        setDrop((current) =>
          current?.id === target?.id && current?.intent === target?.intent ? current : target,
        );
      },
      onDragLeave: (event: DragEvent<HTMLUListElement>) => {
        if (!isDomNode(event.relatedTarget) || !event.currentTarget.contains(event.relatedTarget))
          setDrop(null);
      },
      onDrop: (event: DragEvent<HTMLUListElement>) => {
        if (!drag) return;
        event.preventDefault();
        const target = destination(event);
        end();
        if (!target) return;
        if (target.intent === 'root') move(drag.items, 'root');
        else if (target.intent === 'parent') parent(target.source, target.id);
        else move(drag.items, target.intent, target.target);
      },
    },
  };
}
