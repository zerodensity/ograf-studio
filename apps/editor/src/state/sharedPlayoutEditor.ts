import { create } from 'zustand';
import type { CoordinatedPlayoutSnapshot } from '@ograf-editor/ograf-types';
import type { Composition, TransitionLogicDefinition } from '@ograf-editor/scene-model';
import { useProjectSetStore } from './projectSetStore';
import type { ProjectSetDocument } from './projectSet';
import { getActiveComposition, useProjectStore } from './projectStore';
import { transitionLogicEditorSetSnapshot } from './transitionLogicEditing';
import {
  buildSharedPlayoutPreview,
  getSharedPlayoutLinks,
  plainSharedPlayoutSource,
  publishSharedPlayout,
  type SharedPlayoutLinks,
  type SharedPlayoutSource,
} from './sharedPlayoutPublish';

interface SharedPlayoutEditorState {
  checking: boolean;
  links: SharedPlayoutLinks | null;
  refreshLinks: (() => Promise<boolean>) | null;
  preparingName: string | null;
  publicationName: string | null;
  publicationId: string | null;
  publicationKey: string | null;
  publishedSource: SharedPlayoutSource | null;
  liveSnapshot: CoordinatedPlayoutSnapshot | null;
  manifestRevision: number | undefined;
  error: string;
  retry: (() => void) | null;
}

const initialState: SharedPlayoutEditorState = {
  checking: true,
  links: null,
  refreshLinks: null,
  preparingName: null,
  publicationName: null,
  publicationId: null,
  publicationKey: null,
  publishedSource: null,
  liveSnapshot: null,
  manifestRevision: undefined,
  error: '',
  retry: null,
};

export const useSharedPlayoutEditor = create<SharedPlayoutEditorState>(() => initialState);

export function setSharedPlayoutLiveSnapshot(
  publicationId: string,
  snapshot: CoordinatedPlayoutSnapshot | null,
  activeTemplateId?: string,
  manifestRevision?: number,
): void {
  useSharedPlayoutEditor.setState((state) => {
    if (state.publicationId !== publicationId) return state;
    const source = state.publishedSource;
    const changed =
      source &&
      'plainSet' in source &&
      activeTemplateId &&
      activeTemplateId !== source.templateId &&
      source.plainSet.templates.some(({ id }) => id === activeTemplateId);
    if (!changed && state.liveSnapshot === snapshot && state.manifestRevision === manifestRevision)
      return state;
    return {
      liveSnapshot: snapshot,
      manifestRevision,
      ...(changed && source && 'plainSet' in source && activeTemplateId
        ? { publishedSource: plainSharedPlayoutSource(source.plainSet, activeTemplateId) }
        : {}),
    };
  });
}

interface PreviewTarget {
  key: string;
  /** What a Controller lists for a set; a change sends the set again as an update. */
  listing?: string;
  /** The opened document. Its later copies update the session instead of starting a new one. */
  document: number;
  name: string;
  source: SharedPlayoutSource;
}

const transitionLogicText = new WeakMap<TransitionLogicDefinition, string>();

/** A set's templates in order and its transition logic, which is what a Controller lists. */
function sharedSetListing(set: ProjectSetDocument): string {
  const logic = set.transitionLogic;
  let text = logic && transitionLogicText.get(logic);
  if (logic && text === undefined) {
    text = JSON.stringify(logic);
    transitionLogicText.set(logic, text);
  }
  return JSON.stringify([set.templates.map(({ id, name }) => [id, name]), text ?? null]);
}

type TargetIdentity = Pick<PreviewTarget, 'key' | 'listing'>;
const sameTarget = (left: TargetIdentity | null | undefined, right: TargetIdentity | null) =>
  left?.key === right?.key && left?.listing === right?.listing;

const setOf = (source: SharedPlayoutSource) =>
  'set' in source ? source.set : 'plainSet' in source ? source.plainSet : null;

/**
 * A changed set of the open document updates its session, and so does the set a shared
 * standalone template was just made part of. Program then keeps its place instead of a new Take.
 */
function continuesSession(shared: PreviewTarget, next: PreviewTarget): boolean {
  const former = setOf(shared.source);
  const set = setOf(next.source);
  if (shared.document === next.document) return Boolean(former || set);
  const { source } = shared;
  return (
    !former &&
    'project' in source &&
    Boolean(set?.templates.some(({ project }) => project.id === source.project.id))
  );
}

export function sharedPlayoutTargetKey(
  documentLoadRevision: number,
  coordinatedSetId: string | undefined,
  templateId: string | null,
  projectId: string,
  compositionId: string,
): string {
  return JSON.stringify(
    coordinatedSetId
      ? ['set', documentLoadRevision, coordinatedSetId]
      : ['template', documentLoadRevision, templateId, projectId, compositionId],
  );
}

export function sharedPlayoutSetId(set: ProjectSetDocument | null): string | undefined {
  return set && (set.transitionLogic || set.templates.length > 1) ? set.id : undefined;
}

export function hasSharedPlayoutContent(composition: Composition): boolean {
  return (
    (composition.backgroundPaint ?? composition.backgroundColor) !== 'transparent' ||
    composition.layers.some((layer) => !layer.isGuide) ||
    composition.mediaCues.length > 0 ||
    (composition.frameCues?.length ?? 0) > 0 ||
    composition.customActions.length > 0 ||
    (composition.functions?.length ?? 0) > 0
  );
}

function currentTarget(previous: PreviewTarget | null): PreviewTarget | null {
  const { project, activeCompositionId, documentLoadRevision } = useProjectStore.getState();
  const { projectSet, activeTemplateId } = useProjectSetStore.getState();
  const template = projectSet?.templates.find((item) => item.id === activeTemplateId);
  if (projectSet && template?.project.id !== project.id) return null;
  const composition = getActiveComposition(project, activeCompositionId);
  const setId = sharedPlayoutSetId(projectSet);
  const key = sharedPlayoutTargetKey(
    documentLoadRevision,
    setId,
    activeTemplateId,
    project.id,
    composition.id,
  );
  // The copy of a set stands while its templates are designed, and follows what it lists.
  const listing = projectSet && setId ? sharedSetListing(projectSet) : undefined;
  const target = { key, listing, document: documentLoadRevision };
  if (projectSet?.transitionLogic) {
    if (previous && sameTarget(previous, target)) return previous;
    return {
      ...target,
      name: projectSet.name,
      source: { set: structuredClone(transitionLogicEditorSetSnapshot(projectSet, project)) },
    };
  }
  if (projectSet && projectSet.templates.length > 1 && template) {
    if (previous && sameTarget(previous, target)) return previous;
    const snapshot = structuredClone(transitionLogicEditorSetSnapshot(projectSet, project));
    const former = previous?.source;
    const formerTemplateId =
      former && 'project' in former
        ? snapshot.templates.find((item) => item.project.id === former.project.id)?.id
        : undefined;
    const active = plainSharedPlayoutSource(snapshot, formerTemplateId ?? template.id);
    if (
      !snapshot.templates.some(({ project: candidate }) =>
        candidate.compositions.some(
          (item) => item.id === candidate.mainCompositionId && hasSharedPlayoutContent(item),
        ),
      )
    )
      return null;
    return { ...target, name: snapshot.name, source: active };
  }
  // Both Studio and MCP create empty starters with different timeline defaults. Publishing one
  // would seed Play and freeze the empty copy under the same key used for later authoring.
  if (!hasSharedPlayoutContent(composition)) return null;
  if (previous?.key === key) return previous;
  return {
    ...target,
    name: template?.name ?? project.name,
    source: { project, composition },
  };
}

/** Follow document opens and template selection independently of the docked preview. */
export function installSharedPlayoutAutoFollow(): () => void {
  const lifetime = new AbortController();
  const setState = useSharedPlayoutEditor.setState;
  let desired: PreviewTarget | null = null;
  let published: { target: PreviewTarget; publicationId: string } | undefined;
  let failed: PreviewTarget | undefined;
  let preparing: AbortController | null = null;
  let running = false;
  let queued = false;
  let linkRequest = 0;

  const follow = async () => {
    if (running) return;
    running = true;
    try {
      while (
        !lifetime.signal.aborted &&
        desired &&
        !sameTarget(published?.target, desired) &&
        !sameTarget(failed, desired)
      ) {
        const target = desired;
        setState({ preparingName: target.name, error: '' });
        const preparation = new AbortController();
        preparing = preparation;
        try {
          const artifacts = await buildSharedPlayoutPreview(target.source, preparation.signal);
          if (lifetime.signal.aborted || !sameTarget(desired, target)) continue;
          preparing = null;
          const updates =
            published && continuesSession(published.target, target)
              ? published.publicationId
              : undefined;
          // Once a POST begins, let it settle before sending the next publication.
          const network = linkRequest;
          const links = await publishSharedPlayout(artifacts, lifetime.signal, updates);
          published = { target, publicationId: links.publicationId };
          if (!lifetime.signal.aborted)
            setState((state) => ({
              links: network === linkRequest ? links : state.links,
              publicationName: target.name,
              publicationId: links.publicationId,
              publicationKey: target.key,
              publishedSource: target.source,
              liveSnapshot: state.publicationId === links.publicationId ? state.liveSnapshot : null,
              manifestRevision:
                state.publicationId === links.publicationId ? state.manifestRevision : undefined,
            }));
        } catch (cause) {
          if (lifetime.signal.aborted || preparation.signal.aborted || !sameTarget(desired, target))
            continue;
          failed = target;
          setState({
            error: cause instanceof Error ? cause.message : 'Unable to prepare the shared preview.',
          });
        } finally {
          preparing = null;
        }
      }
    } finally {
      running = false;
      if (!lifetime.signal.aborted) setState({ preparingName: null });
    }
  };

  const schedule = () => {
    if (queued || !useSharedPlayoutEditor.getState().links || lifetime.signal.aborted) return;
    queued = true;
    // Opening a set or navigating to a child updates both stores in the same turn.
    queueMicrotask(() => {
      queued = false;
      if (lifetime.signal.aborted) return;
      let next: PreviewTarget | null;
      try {
        next = currentTarget(desired);
      } catch (cause) {
        preparing?.abort();
        desired = null;
        setState({
          error:
            cause instanceof Error ? cause.message : 'Unable to read the shared preview source.',
        });
        return;
      }
      if (!sameTarget(desired, next)) {
        preparing?.abort();
        failed = undefined;
        setState({ error: '' });
      }
      desired = next;
      void follow();
    });
  };

  // A listener change updates the URLs, leaving the on-air publication and its state alone.
  const refreshLinks = async () => {
    const request = ++linkRequest;
    const links = await getSharedPlayoutLinks(lifetime.signal).catch(() => null);
    if (lifetime.signal.aborted || request !== linkRequest) return false;
    const wasOffline = !useSharedPlayoutEditor.getState().links;
    setState({ checking: false, links });
    if (wasOffline && links) schedule();
    return links !== null;
  };

  setState({
    ...initialState,
    refreshLinks,
    retry: () => {
      failed = undefined;
      desired = null;
      schedule();
    },
  });
  const unsubscribeProject = useProjectStore.subscribe(schedule);
  const unsubscribeSet = useProjectSetStore.subscribe(schedule);
  void refreshLinks();

  return () => {
    lifetime.abort();
    preparing?.abort();
    unsubscribeProject();
    unsubscribeSet();
  };
}
