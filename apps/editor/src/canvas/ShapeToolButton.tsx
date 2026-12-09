import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu';

const HOLD_MS = 450;
const MOVE_TOLERANCE_PX = 8;

interface ShapePress {
  pointerId: number;
  baseX: number;
  baseY: number;
  opened: boolean;
  dispose: () => void;
}

type ShapeMenu = { trigger: HTMLButtonElement; x: number; y: number };

export function ShapeToolButton({
  label,
  addDefault,
  items,
  children,
}: {
  label: string;
  addDefault: () => void;
  items: ContextMenuItem[];
  children: ReactNode;
}) {
  const press = useRef<ShapePress | null>(null);
  const skipPointerClick = useRef(false);
  const [menu, setMenu] = useState<ShapeMenu | null>(null);

  const finishPress = useCallback((cancelled = false) => {
    const active = press.current;
    if (!active) return;
    press.current = null;
    active.dispose();
    if (cancelled) {
      skipPointerClick.current = true;
      if (active.opened) setMenu(null);
    }
  }, []);

  useEffect(() => () => finishPress(), [finishPress]);

  const openMenu = (trigger: HTMLButtonElement) => {
    const rect = trigger.getBoundingClientRect();
    setMenu({ trigger, x: rect.left, y: rect.bottom });
  };

  return (
    <>
      <button
        type="button"
        className="element-tool-button shape-tool-button"
        data-editor-shortcuts="allow"
        aria-label={`Add ${label}`}
        aria-description="Hold or press the down arrow for more shapes."
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        aria-keyshortcuts="ArrowDown Shift+F10 ContextMenu"
        title={menu ? undefined : `Add ${label}. Hold for more shapes.`}
        data-tooltip={`${label} · hold for more shapes`}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary || press.current) return;
          const trigger = event.currentTarget;
          const owner = trigger.ownerDocument.defaultView;
          if (!owner) return;
          skipPointerClick.current = false;
          const listeners = new AbortController();
          const capture = { capture: true, signal: listeners.signal };
          const active: ShapePress = {
            pointerId: event.pointerId,
            baseX: event.clientX,
            baseY: event.clientY,
            opened: false,
            dispose: () => {
              owner.clearTimeout(timer);
              listeners.abort();
            },
          };
          const timer = owner.setTimeout(() => {
            if (press.current !== active || !trigger.isConnected) return;
            active.opened = true;
            skipPointerClick.current = true;
            openMenu(trigger);
          }, HOLD_MS);
          press.current = active;
          owner.addEventListener(
            'pointermove',
            (move) => {
              if (
                move.pointerId === active.pointerId &&
                !active.opened &&
                Math.hypot(move.clientX - active.baseX, move.clientY - active.baseY) >
                  MOVE_TOLERANCE_PX
              )
                finishPress(true);
            },
            capture,
          );
          owner.addEventListener(
            'pointerup',
            (up) => {
              if (up.pointerId === active.pointerId) finishPress();
            },
            capture,
          );
          owner.addEventListener(
            'pointercancel',
            (cancel) => {
              if (cancel.pointerId === active.pointerId) finishPress(true);
            },
            capture,
          );
          owner.addEventListener('blur', () => finishPress(true), { signal: listeners.signal });
        }}
        onLostPointerCapture={(event) => {
          if (press.current?.pointerId === event.pointerId) finishPress(true);
        }}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={(event) => {
          if (
            event.key !== 'ArrowDown' &&
            event.key !== 'ContextMenu' &&
            !(event.shiftKey && event.key === 'F10') &&
            !(event.key === 'Escape' && press.current)
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          finishPress(true);
          if (event.key !== 'Escape') openMenu(event.currentTarget);
        }}
        onClick={(event) => {
          const native = event.nativeEvent;
          const fromPointer = event.detail > 0 || ('pointerType' in native && !!native.pointerType);
          if (skipPointerClick.current && fromPointer) {
            skipPointerClick.current = false;
            event.stopPropagation();
            return;
          }
          setMenu(null);
          addDefault();
        }}
      >
        {children}
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={`${label} shapes`}
          trigger={menu.trigger}
          items={items}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
