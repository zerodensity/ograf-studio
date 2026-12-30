import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
} from 'react';
import {
  layerGroupRows,
  type LayerMove,
  type LayerTreeItem,
  type LayerGroupRow as LayerRow,
} from '@ograf-editor/scene-model';
import type { ContextMenuItem } from '../components/ContextMenu';
import {
  pausedShaderLayerIds,
  restoreShaderLayer,
  subscribeShaderContexts,
} from '@ograf-editor/ograf-runtime';
import { useActiveComposition, useProjectStore } from '../state/projectStore';
import { canSetLayerGroupParent } from '../state/layerGroupParenting';
import { useSelectionStore } from '../state/selectionStore';
import { runDiscreteHistoryStep } from '../state/historyStore';
import { Panel } from './Panel';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { layerBranchGuides, layerListRows, type LayerListRow } from './layerListHierarchy';
import { useLayerListDrag } from './useLayerListDrag';
import {
  AGENT_LAYER_REFERENCE_MIME,
  encodeAgentLayerReference,
} from '../state/agentLayerReference';
import './LayerListPanel.css';
import { useEditorWindow } from '../layout/EditorWindow';
import {
  LayerCropContextMenu,
  type LayerCropMenuPosition,
} from '../components/LayerCropContextMenu';

function LayerVisibilityIcon({ visible }: { visible: boolean }) {
  return (
    <svg viewBox="0 0 18 18" aria-hidden="true">
      <path
        className="layer-visibility-eye"
        d="M1.7 9c1.45-2.55 4.05-4.25 7.3-4.25s5.85 1.7 7.3 4.25c-1.45 2.55-4.05 4.25-7.3 4.25S3.15 11.55 1.7 9Z"
      />
      <circle className="layer-visibility-pupil" cx="9" cy="9" r="2.35" />
      {!visible && <path className="layer-visibility-slash" d="M3 3 15 15" />}
    </svg>
  );
}

function DisclosureIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path
        d={collapsed ? 'M4 2.5 7.5 6 4 9.5' : 'M2.5 4 6 7.5 9.5 4'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ParentLinkIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <path d="M6 6 9 3a3 3 0 0 1 4 4l-3 3M10 10l-3 3a3 3 0 0 1-4-4l3-3M5.5 10.5l5-5" />
    </svg>
  );
}

interface LayerMenu extends LayerCropMenuPosition {
  groupId?: string;
  trigger?: HTMLButtonElement;
}

function memberIds(row: LayerRow) {
  return row.kind === 'group' ? row.layerIds : [row.layer.id];
}

function rowId(row: LayerRow) {
  return row.kind === 'group' ? row.group.id : row.layer.id;
}

export function LayerListPanel() {
  const [pausedShaders, setPausedShaders] = useState<string[]>(() => pausedShaderLayerIds());
  useEffect(() => {
    const update = () => setPausedShaders(pausedShaderLayerIds());
    const unsubscribe = subscribeShaderContexts(update);
    update();
    return unsubscribe;
  }, []);
  const composition = useActiveComposition();
  const projectId = useProjectStore((s) => s.project.id);
  const toggleLayerVisibility = useProjectStore((s) => s.toggleLayerVisibility);
  const toggleLayerGuide = useProjectStore((s) => s.toggleLayerGuide);
  const toggleLayerLock = useProjectStore((s) => s.toggleLayerLock);
  const removeLayer = useProjectStore((s) => s.removeLayer);
  const setLayerParent = useProjectStore((s) => s.setLayerParent);
  const setLayerGroupParent = useProjectStore((s) => s.setLayerGroupParent);
  const groupLayers = useProjectStore((s) => s.groupLayers);
  const updateLayerGroup = useProjectStore((s) => s.updateLayerGroup);
  const ungroupLayerGroup = useProjectStore((s) => s.ungroupLayerGroup);
  const duplicateLayerGroup = useProjectStore((s) => s.duplicateLayerGroup);
  const moveLayerItems = useProjectStore((s) => s.moveLayerItems);
  const selectedLayerIds = useSelectionStore((s) => s.selectedLayerIds);
  const selectMany = useSelectionStore((s) => s.selectMany);
  const toggleManyLayerSelection = useSelectionStore((s) => s.toggleManyLayerSelection);
  const deselectLayer = useSelectionStore((s) => s.deselectLayer);
  const { window: owner } = useEditorWindow();
  const [collapsedParents, setCollapsedParents] = useState<ReadonlySet<string>>(() => new Set());
  const allRows = useMemo(() => layerGroupRows(composition, true), [composition]);
  const layers = useMemo(
    () => new Map(composition.layers.map((layer) => [layer.id, layer])),
    [composition.layers],
  );
  const rows = useMemo(
    () => layerListRows(allRows, layers, collapsedParents),
    [allRows, layers, collapsedParents],
  );
  const branches = useMemo(() => layerBranchGuides(rows), [rows]);
  const selected = new Set(selectedLayerIds);
  const canGroup =
    selected.size > 1 &&
    !allRows.some(
      (row) =>
        row.kind === 'group' &&
        row.layerIds.length === selected.size &&
        row.layerIds.every((id) => selected.has(id)),
    );
  const selectionAnchor = useRef<string | null>(null);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState<LayerMenu | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    const rename = (event: Event) =>
      setEditingId((event as CustomEvent<{ groupId: string }>).detail.groupId);
    owner.addEventListener('ograf:rename-layer-group', rename);
    if (owner !== window) window.addEventListener('ograf:rename-layer-group', rename);
    return () => {
      owner.removeEventListener('ograf:rename-layer-group', rename);
      if (owner !== window) window.removeEventListener('ograf:rename-layer-group', rename);
    };
  }, [owner]);
  useEffect(() => {
    selectionAnchor.current = null;
    setCollapsedParents(new Set());
    setMenu(null);
    setEditingId(null);
    setError('');
  }, [projectId, composition.id]);

  function setParentCollapsed(id: string, collapsed: boolean) {
    setCollapsedParents((previous) => {
      if (previous.has(id) === collapsed) return previous;
      const next = new Set(previous);
      if (collapsed) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function edit(label: string, mutate: () => void) {
    try {
      runDiscreteHistoryStep(mutate, label);
      setError('');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  }
  function move(items: LayerTreeItem[], intent: LayerMove, target?: LayerTreeItem) {
    edit('Move layers', () => moveLayerItems(items, intent, target));
  }
  const { drag, drop, start, listProps } = useLayerListDrag(
    composition,
    move,
    (source, parentId) => {
      const changed =
        'groupId' in source
          ? edit('Parent group to layer', () => setLayerGroupParent(source.groupId, parentId))
          : edit('Change layer parent', () => setLayerParent(source.layerId, parentId));
      if (changed) setParentCollapsed(parentId, false);
    },
  );
  function choose(row: LayerListRow, event: MouseEvent) {
    if (event.shiftKey && selectionAnchor.current) {
      const first = rows.findIndex((item) => rowId(item) === selectionAnchor.current);
      const last = rows.indexOf(row);
      if (first >= 0 && last >= 0) {
        selectMany(rows.slice(Math.min(first, last), Math.max(first, last) + 1).flatMap(memberIds));
        return;
      }
    }
    selectionAnchor.current = rowId(row);
    if (event.ctrlKey || event.metaKey) toggleManyLayerSelection(memberIds(row));
    else selectMany(memberIds(row));
  }
  function rowSelection(row: LayerRow) {
    if (row.kind === 'group') return row.layerIds;
    return selected.has(row.layer.id) ? selectedLayerIds : [row.layer.id];
  }
  function openMenu(row: LayerRow, event: MouseEvent, trigger?: HTMLButtonElement) {
    event.preventDefault();
    const bounds = trigger?.getBoundingClientRect();
    const layerIds = rowSelection(row);
    selectMany(layerIds);
    setMenu({
      x: bounds?.left ?? event.clientX,
      y: bounds?.bottom ?? event.clientY,
      layerIds,
      ...(row.kind === 'group' ? { groupId: row.group.id } : {}),
      ...(trigger ? { trigger } : {}),
    });
  }
  function beginDrag(row: LayerRow, event: DragEvent<HTMLLIElement>) {
    const multiple =
      row.kind === 'group' &&
      row.layerIds.length < selected.size &&
      row.layerIds.every((id) => selected.has(id));
    const ids = multiple ? selectedLayerIds : rowSelection(row);
    const groupId = row.kind === 'group' && !multiple ? row.group.id : undefined;
    const locked = ids.some((id) => layers.get(id)?.isLocked);
    event.dataTransfer.effectAllowed = locked ? 'copy' : 'copyMove';
    if (row.kind === 'layer') {
      const { layer } = row;
      event.dataTransfer.setData(
        AGENT_LAYER_REFERENCE_MIME,
        encodeAgentLayerReference({
          layerId: layer.id,
          name: layer.name,
          elementType: layer.element.type,
        }),
      );
    }
    if (locked) {
      if (row.kind === 'group') event.preventDefault();
      setError('Unlock all selected layers before moving them.');
      return;
    }
    event.dataTransfer.setData('text/plain', rowId(row));
    start(ids, groupId);
    if (!ids.every((id) => selected.has(id)) || ids.length !== selected.size) selectMany(ids);
  }
  function groupSelected(ids: string[]) {
    edit('Group layers', () => {
      const id = groupLayers(ids);
      if (id) setEditingId(id);
    });
  }
  function actionsFor(context: LayerMenu): ContextMenuItem[] {
    const { layerIds, groupId } = context;
    const row = allRows.find((item) => item.kind === 'group' && item.group.id === groupId);
    const group = row?.kind === 'group' ? row.group : undefined;
    const items: LayerTreeItem[] = group
      ? [{ groupId: group.id }]
      : layerIds.map((layerId) => ({ layerId }));
    const nested = group ? !!group.parentGroupId : layerIds.some((id) => !!layers.get(id)?.groupId);
    const locked = layerIds.some((id) => layers.get(id)?.isLocked);
    const commands: ContextMenuItem[] = [];
    if (group) {
      commands.push(
        { id: 'rename', label: 'Rename', onSelect: () => setEditingId(group.id) },
        {
          id: 'color',
          label: 'Group color',
          onSelect: () => undefined,
          colorValue: group.color,
          colorAlpha: false,
          onColorChange: (color) => updateLayerGroup(group.id, { color }),
        },
        {
          id: 'duplicate',
          label: 'Duplicate group',
          onSelect: () => edit('Duplicate group', () => selectMany(duplicateLayerGroup(group.id))),
        },
        {
          id: 'ungroup',
          label: 'Ungroup',
          disabled: locked,
          onSelect: () => edit('Ungroup layers', () => ungroupLayerGroup(group.id)),
        },
      );
      if (canSetLayerGroupParent(composition, group.id, null)) {
        commands.push({
          id: 'clear-group-parent',
          label: 'Remove group parent',
          onSelect: () => edit('Remove group parent', () => setLayerGroupParent(group.id, null)),
        });
      }
    } else if (layerIds.length > 1 && canGroup) {
      commands.push({
        id: 'group',
        label: 'Group selection',
        disabled: locked,
        onSelect: () => groupSelected(layerIds),
      });
    }
    commands.push(
      {
        id: 'up',
        label: 'Move Up',
        separatorBefore: commands.length > 0,
        disabled: locked,
        onSelect: () => move(items, 'up'),
      },
      { id: 'down', label: 'Move Down', disabled: locked, onSelect: () => move(items, 'down') },
    );
    if (nested)
      commands.push({
        id: 'out',
        label: 'Move out of group',
        disabled: locked,
        onSelect: () => move(items, 'out'),
      });
    return commands;
  }

  function branchGuides(index: number) {
    const guides = branches[index]!;
    if (!guides.length) return null;
    return (
      <span className="layer-list-guides" aria-hidden="true">
        {guides.map(({ color, lastChild }, depth) => (
          <span
            key={depth}
            className={lastChild === index ? 'end' : undefined}
            style={{ color: lastChild < index ? 'transparent' : color }}
          />
        ))}
      </span>
    );
  }

  function groupControls(row: Extract<LayerListRow, { kind: 'group' }>, index: number) {
    const { group, layerIds: ids } = row;
    const parentId = row.externalParentId;
    const parentName =
      parentId === undefined ? 'Mixed parents' : parentId && layers.get(parentId)?.name;
    const visible = ids.some((id) => layers.get(id)?.isVisible);
    const locked = ids.every((id) => layers.get(id)?.isLocked);
    const toggle = () =>
      edit(group.collapsed ? 'Expand group' : 'Collapse group', () =>
        updateLayerGroup(group.id, { collapsed: !group.collapsed }),
      );
    return (
      <>
        <button
          type="button"
          className={`layer-list-icon-btn layer-list-visibility-btn${visible ? ' is-visible' : ''}`}
          aria-label={(visible ? 'Hide ' : 'Show ') + group.name}
          title={visible ? 'Hide group' : 'Show group'}
          onClick={() =>
            edit(visible ? 'Hide group' : 'Show group', () =>
              updateLayerGroup(group.id, { visible: !visible }),
            )
          }
        >
          <LayerVisibilityIcon visible={visible} />
        </button>
        {branchGuides(index)}
        <button
          type="button"
          className="layer-list-icon-btn layer-list-disclosure"
          aria-expanded={!group.collapsed}
          aria-label={(group.collapsed ? 'Expand ' : 'Collapse ') + group.name}
          onClick={toggle}
        >
          <DisclosureIcon collapsed={group.collapsed} />
          <svg
            viewBox="0 0 16 16"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            aria-hidden="true"
          >
            <path d="M1.5 4V2.8H6l1.8 2h6.7v8.4h-13z" strokeLinejoin="round" />
          </svg>
        </button>
        {editingId === group.id ? (
          <input
            className="layer-list-rename"
            aria-label="Group name"
            defaultValue={group.name}
            autoFocus
            onFocus={(event) => {
              event.currentTarget.select();
              event.currentTarget.scrollIntoView({ block: 'nearest' });
            }}
            onContextMenu={(event) => event.stopPropagation()}
            onBlur={(event) => {
              const name = event.currentTarget.value.trim();
              setEditingId(null);
              if (name && name !== group.name)
                edit('Rename group', () => updateLayerGroup(group.id, { name }));
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') event.currentTarget.value = group.name;
              if (event.key === 'Enter' || event.key === 'Escape') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="layer-list-group-name"
            data-editor-shortcuts="allow"
            aria-label={'Select group ' + group.name}
            title={
              group.name +
              ' · Double-click to rename · Drag onto a layer to parent or an edge to reorder'
            }
            onClick={(event) => choose(row, event)}
            onDoubleClick={() => setEditingId(group.id)}
            onKeyDown={(event) => {
              if (event.key === 'F2') setEditingId(group.id);
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                if (group.collapsed === (event.key === 'ArrowRight')) toggle();
              } else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <span>{group.name}</span>
            {parentName && (
              <span
                className="layer-list-parent"
                title={parentId ? 'Parent: ' + parentName : 'Group members have different parents'}
              >
                <ParentLinkIcon />
                <span>{parentName}</span>
              </span>
            )}
          </button>
        )}
        <span className="layer-list-count" title={ids.length + ' layers'}>
          {ids.length}
        </span>
        <button
          type="button"
          className={`layer-list-icon-btn layer-list-secondary${locked ? ' active' : ''}`}
          title={locked ? 'Unlock group' : 'Lock group'}
          aria-label={(locked ? 'Unlock ' : 'Lock ') + group.name}
          onClick={() =>
            edit(locked ? 'Unlock group' : 'Lock group', () =>
              updateLayerGroup(group.id, { locked: !locked }),
            )
          }
        >
          {locked ? '🔒' : '🔓'}
        </button>
        <button
          type="button"
          className="layer-list-icon-btn"
          aria-label={'Actions for ' + group.name}
          aria-haspopup="menu"
          title="Group actions"
          onClick={(event) => openMenu(row, event, event.currentTarget)}
        >
          ⋯
        </button>
      </>
    );
  }
  return (
    <Panel title="Layers">
      {error && (
        <p role="alert" className="layer-list-error">
          {error}
        </p>
      )}
      <CollapsibleSection
        sectionId="layers.stack"
        title={`Layer stack (${layers.size})`}
        contentClassName="layer-list-section-content"
        actions={
          canGroup ? (
            <button
              type="button"
              className="layer-list-group-create"
              title="Group selected layers"
              onClick={() => groupSelected(selectedLayerIds)}
            >
              Group
            </button>
          ) : undefined
        }
      >
        {rows.length === 0 ? (
          <p className="panel-placeholder">No layers yet. Add one from the canvas toolbar.</p>
        ) : (
          <>
            <p className="layer-list-drag-hint">
              Drop a layer or group on a layer to parent, a folder to nest, or an edge to reorder.
            </p>
            <ul className="layer-list" {...listProps}>
              {rows.map((row, index) => {
                const id = rowId(row);
                const ids = memberIds(row);
                const picked = ids.length > 0 && ids.every((member) => selected.has(member));
                const className = [
                  picked && 'active',
                  drag && ids.every((member) => drag.layerIds.has(member)) && 'dragging',
                  drop?.id === id && 'drop-' + drop.intent,
                ]
                  .filter(Boolean)
                  .join(' ');
                if (row.kind === 'group') {
                  const { group } = row;
                  return (
                    <li
                      key={'group:' + id}
                      data-group-id={id}
                      className={'layer-list-group-header ' + className}
                      style={{ '--group-color': group.color } as CSSProperties}
                      draggable={
                        editingId !== id && !ids.every((member) => layers.get(member)?.isLocked)
                      }
                      onDragStart={(event) => beginDrag(row, event)}
                      onContextMenu={(event) => openMenu(row, event)}
                    >
                      {groupControls(row, index)}
                    </li>
                  );
                }
                const { layer } = row;
                const parent = layer.parentId ? layers.get(layer.parentId) : null;
                const collapsed = collapsedParents.has(id);
                return (
                  <li
                    key={'layer:' + id}
                    data-layer-id={id}
                    draggable
                    className={className}
                    onClick={(event) => choose(row, event)}
                    onContextMenu={(event) => openMenu(row, event)}
                    onDragStart={(event) => beginDrag(row, event)}
                  >
                    <button
                      type="button"
                      className={`layer-list-icon-btn layer-list-visibility-btn${layer.isVisible ? ' is-visible' : ''}`}
                      title={layer.isVisible ? 'Hide layer' : 'Show layer'}
                      aria-label={layer.isVisible ? 'Hide layer' : 'Show layer'}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLayerVisibility(layer.id);
                      }}
                    >
                      <LayerVisibilityIcon visible={layer.isVisible} />
                    </button>
                    {branchGuides(index)}
                    <span
                      className="layer-list-drag-handle"
                      title={
                        parent
                          ? 'Transform parent: ' + parent.name
                          : 'Drag to parent/reorder, or drop in AI Assistant to reference this layer'
                      }
                    >
                      {row.hasChildren && (
                        <button
                          type="button"
                          className="layer-list-icon-btn layer-list-parent-toggle"
                          aria-expanded={!collapsed}
                          aria-label={(collapsed ? 'Expand ' : 'Collapse ') + layer.name}
                          title={collapsed ? 'Show child rows' : 'Hide child rows'}
                          onClick={(event) => {
                            event.stopPropagation();
                            setParentCollapsed(id, !collapsed);
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                            event.preventDefault();
                            event.stopPropagation();
                            setParentCollapsed(id, event.key === 'ArrowLeft');
                          }}
                        >
                          <DisclosureIcon collapsed={collapsed} />
                        </button>
                      )}
                      {parent && <ParentLinkIcon />}
                      {(!parent || !row.hasChildren) && '⠿'}
                    </span>
                    <span
                      className="layer-list-name"
                      title={parent ? `${layer.name} · child of ${parent.name}` : layer.name}
                    >
                      {layer.name}
                    </span>
                    {drop?.intent === 'parent' && drop.id === id && drag?.groupId ? (
                      <span className="layer-list-parent-target">Set parent</span>
                    ) : parent && row.externalParentId ? (
                      <span className="layer-list-parent" title={'Parent: ' + parent.name}>
                        {parent.name}
                      </span>
                    ) : null}
                    {pausedShaders.includes(layer.id) && (
                      <button
                        type="button"
                        className="layer-list-shader-paused"
                        title="Shader paused: too many WebGL views. Request restoration."
                        onClick={(event) => {
                          event.stopPropagation();
                          restoreShaderLayer(layer.id);
                        }}
                      >
                        ⚠ Restore
                      </button>
                    )}
                    <button
                      type="button"
                      className={`layer-list-icon-btn layer-list-secondary${layer.isLocked ? ' active' : ''}`}
                      title={layer.isLocked ? 'Unlock layer' : 'Lock layer'}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLayerLock(layer.id);
                      }}
                    >
                      {layer.isLocked ? '🔒' : '🔓'}
                    </button>
                    <button
                      type="button"
                      className={`layer-list-icon-btn layer-list-secondary${layer.isGuide ? ' active' : ''}`}
                      title="Toggle guide layer (excluded from export)"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleLayerGuide(layer.id);
                      }}
                    >
                      G
                    </button>
                    <button
                      type="button"
                      className="layer-list-icon-btn layer-list-secondary"
                      title="Delete layer"
                      onClick={(e) => {
                        e.stopPropagation();
                        edit(`Delete “${layer.name}”`, () => {
                          removeLayer(layer.id);
                          if (selected.has(layer.id)) deselectLayer(layer.id);
                        });
                      }}
                    >
                      {'✕'}
                    </button>
                  </li>
                );
              })}
              {drag && (
                <li
                  data-root-drop="true"
                  className={
                    'layer-list-root-drop' + (drop?.intent === 'root' ? ' drop-inside' : '')
                  }
                >
                  Move to top level
                </li>
              )}
            </ul>
          </>
        )}
      </CollapsibleSection>
      {menu ? (
        <LayerCropContextMenu
          menu={menu}
          actions={actionsFor(menu)}
          {...(menu.trigger && { trigger: menu.trigger })}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </Panel>
  );
}
