import { ColorInput } from './ColorInput';
import { useEditorWindow } from '../layout/EditorWindow';
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import './ContextMenu.css';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactElement;
  onSelect: () => void;
  colorValue?: string;
  colorAlpha?: boolean;
  onColorChange?: (value: string) => void;
  disabled?: boolean;
  separatorBefore?: boolean;
  title?: string;
}

interface ContextMenuProps {
  x: number;
  y: number;
  ariaLabel: string;
  items: ContextMenuItem[];
  onClose: () => void;
  trigger?: HTMLButtonElement;
}

export function ContextMenu({ x, y, ariaLabel, items, onClose, trigger }: ContextMenuProps) {
  const { window, document } = useEditorWindow();
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ x, y });
  const iconsOnly = items.length > 0 && items.every((item) => item.icon);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const margin = 6;
    const rect = menu.getBoundingClientRect();
    setPosition({
      x: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      y: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    });
    (menu.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu).focus({
      preventScroll: true,
    });
  }, [x, y, window]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (
        !menuRef.current?.contains(event.target as Node) &&
        !(event.target as Element).closest?.('.color-input-popover')
      )
        onClose();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        trigger?.focus({ preventScroll: true });
      } else if (
        trigger &&
        event.key === 'Tab' &&
        menuRef.current?.contains(document.activeElement)
      ) {
        onClose();
        trigger.focus({ preventScroll: true });
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    const handleBlur = () => {
      if (!document.querySelector('.color-input-popover')) onClose();
    };
    const handleScroll = (event: Event) => {
      if (!(event.target as Element).closest?.('.color-input-popover')) onClose();
    };
    window.addEventListener('blur', handleBlur);
    window.addEventListener('resize', onClose);
    document.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('resize', onClose);
      document.removeEventListener('scroll', handleScroll, true);
    };
  }, [onClose, trigger, window, document]);

  return createPortal(
    <div
      ref={menuRef}
      className={iconsOnly ? 'context-menu context-menu-icons' : 'context-menu'}
      role="menu"
      tabIndex={-1}
      aria-label={ariaLabel}
      style={{ left: position.x, top: position.y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (!trigger || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        const options = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            'button[role="menuitem"]:not(:disabled)',
          ),
        );
        if (!options.length) return;
        const current = options.findIndex((option) => option === document.activeElement);
        event.preventDefault();
        event.stopPropagation();
        const last = options.length - 1;
        let next = 0;
        if (event.key === 'End') next = last;
        if (event.key === 'ArrowDown') next = (current + 1) % options.length;
        if (event.key === 'ArrowUp') next = current > 0 ? current - 1 : last;
        options[next]?.focus({ preventScroll: true });
      }}
    >
      {items.map((item) =>
        item.colorValue && item.onColorChange ? (
          <label
            key={item.id}
            className={`context-menu-color${item.separatorBefore ? ' with-separator' : ''}`}
            role="menuitem"
            title={item.title}
          >
            <span>{item.label}</span>
            <ColorInput
              label={item.label}
              value={item.colorValue}
              alpha={item.colorAlpha}
              disabled={item.disabled}
              onChange={(value) => item.onColorChange?.(value)}
            />
          </label>
        ) : (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            aria-label={item.icon ? item.label : undefined}
            className={item.separatorBefore ? 'with-separator' : undefined}
            disabled={item.disabled}
            title={item.title ?? (item.icon ? item.label : undefined)}
            tabIndex={trigger ? -1 : undefined}
            onClick={() => {
              if (item.disabled) return;
              item.onSelect();
              onClose();
              trigger?.focus({ preventScroll: true });
            }}
          >
            {item.icon ?? item.label}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
