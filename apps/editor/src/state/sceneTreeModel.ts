import type { Project } from '@ograf-editor/scene-model';
import {
  buildProjectSetSceneTree,
  buildTemplateSceneTree,
  type ProjectSetDocument,
  type ProjectSetSceneNode,
} from './projectSet';

/** Scope the tree before searching, using the editor's latest unsaved template. */
export function buildOutlinerTree(
  set: ProjectSetDocument,
  activeTemplateId: string,
  activeProject: Project,
  templateOnly: boolean,
): ProjectSetSceneNode {
  const active = set.templates.find((template) => template.id === activeTemplateId);
  if (templateOnly && active) return buildTemplateSceneTree({ ...active, project: activeProject });
  return buildProjectSetSceneTree({
    ...set,
    activeTemplateId,
    templates: set.templates.map((template) =>
      template === active ? { ...template, project: activeProject } : template,
    ),
  });
}

/** Start a template switch with the same composition folders visible as in a standalone file. */
export function activeSceneTreeBranch(root: ProjectSetSceneNode, activeTemplateId: string) {
  const active =
    root.kind === 'template'
      ? root
      : root.children.find(
          (node) => node.kind === 'template' && node.templateId === activeTemplateId,
        );
  const expanded = new Set([root.id]);
  if (active) {
    expanded.add(active.id);
    for (const child of active.children) expanded.add(child.id);
  }
  return { expanded, selectedId: active?.id ?? root.id };
}

/** Keep local tree navigation until a corresponding saved group disclosure changes. */
export function sceneGroupDisclosures(root: ProjectSetSceneNode) {
  const values = new Map<string, boolean>();
  function collect(node: ProjectSetSceneNode) {
    if (node.layerGroup) values.set(node.id, !node.layerGroup.collapsed);
    if (
      node.kind === 'set' ||
      node.kind === 'template' ||
      node.kind === 'composition' ||
      node.kind === 'layers' ||
      node.kind === 'layer-group'
    )
      node.children.forEach(collect);
  }
  collect(root);
  return values;
}

export function reconcileSceneGroupDisclosures(
  current: Set<string>,
  previous: ReadonlyMap<string, boolean>,
  next: ReadonlyMap<string, boolean>,
): Set<string> {
  let changed: Set<string> | undefined;
  for (const id of previous.keys()) {
    if (!next.has(id) && current.has(id)) (changed ??= new Set(current)).delete(id);
  }
  for (const [id, open] of next) {
    if (previous.get(id) === open || current.has(id) === open) continue;
    changed ??= new Set(current);
    if (open) changed.add(id);
    else changed.delete(id);
  }
  return changed ?? current;
}

export interface VisibleSceneTreeNode {
  node: ProjectSetSceneNode;
  depth: number;
  parentId: string | null;
  position: number;
  siblingCount: number;
}

/** Keeps matching branches and their ancestors; matching folders retain their descendants. */
export function filterSceneTree(
  root: ProjectSetSceneNode,
  query: string,
): ProjectSetSceneNode | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return root;
  const visit = (node: ProjectSetSceneNode): ProjectSetSceneNode | null => {
    if (`${node.label} ${node.kind} ${node.referencePath ?? ''}`.toLowerCase().includes(needle))
      return node;
    const children = node.children
      .map(visit)
      .filter((child): child is ProjectSetSceneNode => !!child);
    return children.length ? { ...node, children } : null;
  };
  return visit(root);
}

export function visibleSceneTreeNodes(
  root: ProjectSetSceneNode,
  expanded: ReadonlySet<string>,
  expandAll = false,
): VisibleSceneTreeNode[] {
  const result: VisibleSceneTreeNode[] = [];
  const visit = (
    node: ProjectSetSceneNode,
    depth: number,
    parentId: string | null,
    position: number,
    siblingCount: number,
  ) => {
    result.push({ node, depth, parentId, position, siblingCount });
    if (expandAll || expanded.has(node.id))
      node.children.forEach((child, index) =>
        visit(child, depth + 1, node.id, index + 1, node.children.length),
      );
  };
  visit(root, 0, null, 1, 1);
  return result;
}

export function findSceneTreePath(
  root: ProjectSetSceneNode,
  matches: (node: ProjectSetSceneNode) => boolean,
): ProjectSetSceneNode[] | null {
  if (matches(root)) return [root];
  for (const child of root.children) {
    const path = findSceneTreePath(child, matches);
    if (path) return [root, ...path];
  }
  return null;
}
