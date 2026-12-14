import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createComposition,
  createFieldDefinition,
  createImageLayer,
  createProject,
} from '@ograf-editor/scene-model';
import {
  activeSceneTreeBranch,
  buildOutlinerTree,
  filterSceneTree,
  findSceneTreePath,
  visibleSceneTreeNodes,
} from './sceneTreeModel';
import { activateSceneTreeNode, applyProjectSetChange } from './projectSetSession';
import { useProjectStore } from './projectStore';
import { useProjectSetStore } from './projectSetStore';
import { useSelectionStore } from './selectionStore';
import {
  addProjectSetTemplate,
  addProjectSetControl,
  buildProjectSetSceneTree,
  createProjectSet,
  resolveProjectSetTemplate,
  setProjectSetControlValue,
  type ProjectSetSceneNode,
} from './projectSet';

vi.mock('./historyStore', () => ({
  resetHistory: vi.fn(),
  runDiscreteHistoryStep: (mutation: () => unknown) => mutation(),
}));

const node = (
  id: string,
  label: string,
  children: ProjectSetSceneNode[] = [],
): ProjectSetSceneNode => ({ id, label, kind: 'assets', children });
const root = node('set', 'Evening Show', [
  node('news', 'News', [
    node('assets', 'Assets', [node('logo', 'Station Logo', [node('use', 'Logo on air')])]),
  ]),
  node('sports', 'Sports'),
]);

describe('Scene Tree explorer', () => {
  beforeEach(() => {
    useProjectSetStore.getState().clearProjectSet();
    useProjectStore.getState().newProject();
    useSelectionStore.getState().select(null);
  });

  it('searches deeply while retaining ancestors and uses of a matched asset', () => {
    const filtered = filterSceneTree(root, 'station logo')!;
    expect(visibleSceneTreeNodes(filtered, new Set(), true).map((item) => item.node.id)).toEqual([
      'set',
      'news',
      'assets',
      'logo',
      'use',
    ]);
    expect(filterSceneTree(root, 'missing')).toBeNull();
    expect(root.children).toHaveLength(2);
  });

  it('provides keyboard order and ancestry without exposing collapsed descendants', () => {
    expect(visibleSceneTreeNodes(root, new Set(['set'])).map((item) => item.node.id)).toEqual([
      'set',
      'news',
      'sports',
    ]);
    const path = findSceneTreePath(root, (item) => item.id === 'use')!;
    expect(path.map((item) => item.id)).toEqual(['set', 'news', 'assets', 'logo', 'use']);
    const visible = visibleSceneTreeNodes(root, new Set(path.map((item) => item.id)));
    expect(visible.find((item) => item.node.id === 'logo')).toMatchObject({
      depth: 3,
      parentId: 'assets',
      position: 1,
      siblingCount: 1,
    });
  });

  it('opens only the active template and its compositions on each switch', () => {
    const first = createProject({ name: 'News' });
    const second = createProject({ name: 'Sports' });
    const set = addProjectSetTemplate(createProjectSet('Show', first), second);
    for (const active of [set.templates[0]!, set.templates[1]!, set.templates[0]!]) {
      const tree = buildOutlinerTree(set, active.id, active.project, false);
      const { selectedId, expanded } = activeSceneTreeBranch(tree, active.id);
      const rows = visibleSceneTreeNodes(tree, expanded);
      expect(rows.filter((row) => row.node.kind === 'template')).toHaveLength(2);
      expect(
        rows.filter((row) => row.node.kind === 'composition').map((row) => row.node.templateId),
      ).toEqual([active.id]);
      expect(rows.find((row) => row.node.id === selectedId)?.node.templateId).toBe(active.id);
      expect(rows.some((row) => row.node.kind === 'layers')).toBe(true);
      const other = tree.children.find(
        (node) => node.kind === 'template' && node.id !== selectedId,
      )!;
      expanded.add(other.id);
      expect(
        visibleSceneTreeNodes(tree, expanded).filter((row) => row.node.kind === 'composition'),
      ).toHaveLength(2);
    }
  });

  it('scopes search to the live template before matching any set or sibling nodes', () => {
    const first = createProject({ name: 'News' });
    const second = createProject({ name: 'Sports' });
    const set = addProjectSetTemplate(createProjectSet('Show', first), second);
    const active = set.templates[0]!;
    const live = structuredClone(active.project);
    const layer = createImageLayer();
    layer.name = 'Updated logo';
    live.compositions[0]!.layers.push(layer);
    const scoped = buildOutlinerTree(set, active.id, live, true);
    expect(scoped.kind).toBe('template');
    expect(filterSceneTree(scoped, 'Sports')).toBeNull();
    expect(filterSceneTree(scoped, 'Shared Controls')).toBeNull();
    const match = filterSceneTree(scoped, 'Updated logo')!;
    const rows = visibleSceneTreeNodes(match, new Set(), true);
    expect(rows[0]).toMatchObject({ depth: 0, parentId: null, siblingCount: 1 });
    expect(rows.at(-1)?.node.targetId).toBe(layer.id);
    expect(
      filterSceneTree(buildOutlinerTree(set, set.templates[1]!.id, second, true), 'Updated logo'),
    ).toBeNull();
    expect(set.templates).toHaveLength(2);
    expect(active.project.compositions[0]!.layers).toHaveLength(0);
    expect(
      filterSceneTree(buildOutlinerTree(set, active.id, live, false), 'Sports'),
    ).not.toBeNull();
  });

  it('retains standalone composition expansion and handles an empty set', () => {
    const project = createProject();
    const set = createProjectSet('Show', project);
    const active = set.templates[0]!;
    const tree = buildOutlinerTree(set, active.id, project, true);
    expect(activeSceneTreeBranch(tree, active.id).expanded).toEqual(
      new Set([tree.id, ...tree.children.map((child) => child.id)]),
    );
    const empty = buildOutlinerTree({ ...set, templates: [] }, '', project, false);
    expect(activeSceneTreeBranch(empty, '')).toEqual({
      selectedId: empty.id,
      expanded: new Set([empty.id]),
    });
  });

  it('selects an asset instance in its actual composition without changing the main composition', () => {
    const project = createProject();
    const composition = createComposition({ name: 'Nested scene' });
    const layer = createImageLayer();
    composition.layers.push(layer);
    project.compositions.push(composition);
    useProjectStore.getState().loadProject(project);
    activateSceneTreeNode({
      id: 'use',
      kind: 'asset-instance',
      label: 'Logo use',
      compositionId: composition.id,
      targetId: layer.id,
      targetKind: 'layer',
      children: [],
    });
    expect(useProjectStore.getState().activeCompositionId).toBe(composition.id);
    expect(useProjectStore.getState().project.mainCompositionId).toBe(project.mainCompositionId);
    expect(useSelectionStore.getState().selectedLayerId).toBe(layer.id);
  });

  it('preserves outgoing template edits when navigating to another template layer', () => {
    const first = createProject({ name: 'News' });
    const second = createProject({ name: 'Sports' });
    const layer = createImageLayer();
    second.compositions[0]!.layers.push(layer);
    const set = addProjectSetTemplate(createProjectSet('Show', first), second);
    useProjectSetStore.getState().setProjectSet(set);
    useProjectSetStore.getState().setActiveTemplateId(set.templates[0]!.id);
    useProjectStore.getState().loadProject(first);
    useProjectStore.getState().setProjectMeta({ description: 'Unsaved edits' });
    const path = findSceneTreePath(
      buildProjectSetSceneTree(set),
      (node) => node.kind === 'layer' && node.targetId === layer.id,
    )!;
    activateSceneTreeNode(path.at(-1)!);
    expect(useProjectSetStore.getState().activeTemplateId).toBe(set.templates[1]!.id);
    expect(useProjectSetStore.getState().projectSet!.templates[0]!.project.description).toBe(
      'Unsaved edits',
    );
    expect(useSelectionStore.getState().selectedLayerId).toBe(layer.id);
  });

  it('keeps the selected scene and layer when editing an inherited control from the explorer', () => {
    const project = createProject({ name: 'News' });
    const nested = createComposition({ name: 'Nested scene' });
    const field = createFieldDefinition('text', {
      key: 'headline',
      defaultValue: 'Local headline',
    });
    const layer = createImageLayer();
    nested.dataFields.push(field);
    nested.layers.push(layer);
    project.compositions.push(nested);
    let set = createProjectSet('Show', project);
    const templateId = set.templates[0]!.id;
    set = addProjectSetControl(set, templateId, nested.id, field.id, project);
    useProjectSetStore.getState().setProjectSet(set);
    useProjectSetStore.getState().setActiveTemplateId(templateId);
    useProjectStore.getState().loadProject(resolveProjectSetTemplate(set, templateId));
    useProjectStore.getState().setActiveComposition(nested.id);
    useSelectionStore.getState().select(layer.id);
    const changed = setProjectSetControlValue(set, set.controls[0]!.field.id, 'Shared headline');

    applyProjectSetChange(changed, true);

    const current = useProjectStore.getState();
    expect(current.activeCompositionId).toBe(nested.id);
    expect(useSelectionStore.getState().selectedLayerId).toBe(layer.id);
    expect(
      current.project.compositions.find((item) => item.id === nested.id)!.dataFields[0]!
        .defaultValue,
    ).toBe('Shared headline');
  });
});
