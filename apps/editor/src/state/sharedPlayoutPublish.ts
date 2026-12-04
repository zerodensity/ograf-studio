import { getExportProfile, type ExportArtifacts } from '@ograf-editor/codegen';
import type { Composition, FieldValue, Project } from '@ograf-editor/scene-model';
import { buildCoordinatedProjectSetArtifactsTask } from './coordinatedCompileTask';
import { awaitExportOperation } from './exportAbort';
import { buildExportArtifacts } from './ografCompatibility';
import {
  assertStudioRendererPluginsAllowed,
  useRendererPluginSettingsStore,
} from './pluginSettingsStore';
import type { ProjectSetDocument } from './projectSet';
import { withSharedPlayoutDockThumbnails } from './sharedPlayoutThumbnails';

export type SharedPlayoutSource =
  { project: Project; composition: Composition } | { set: ProjectSetDocument };

export interface SharedPlayoutLinks {
  viewerUrl: string;
  /** The graphic alone on a transparent page, for a browser source in OBS or a vision mixer. */
  outputUrl: string;
  operatorUrl: string;
  /** The operator controls laid out as a panel, for a custom browser dock in OBS. */
  dockUrl: string;
}

export type SharedPlayoutFeedTarget =
  { kind: 'graphic' } | { kind: 'slot'; slotId: string; stateId: string };

export interface SharedPlayoutFeed {
  publicationId: string;
  sequence: number;
  target: SharedPlayoutFeedTarget;
  data: Record<string, FieldValue>;
}

const sharedPlayoutApi = '/api/shared-playout';

export async function getSharedPlayoutLinks(
  signal: AbortSignal,
): Promise<SharedPlayoutLinks | null> {
  const response = await fetch(`${sharedPlayoutApi}/status`, { signal, cache: 'no-store' });
  if (!response.ok) return null;
  const status = (await response.json()) as Partial<SharedPlayoutLinks & { enabled: boolean }>;
  return status?.enabled === true ? browserLinks(status) : null;
}

function browserLink(value: string): string {
  const url = new URL(value, window.location.href);
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new Error('The shared playout server returned an invalid link.');
  return url.href;
}

function browserLinks(value: Partial<SharedPlayoutLinks>): SharedPlayoutLinks {
  const link = (url: unknown) => {
    if (typeof url !== 'string' || !url)
      throw new Error(
        'The shared playout server did not return its viewer, output, operator and dock links.',
      );
    return browserLink(url);
  };
  return {
    viewerUrl: link(value.viewerUrl),
    outputUrl: link(value.outputUrl),
    operatorUrl: link(value.operatorUrl),
    dockUrl: link(value.dockUrl),
  };
}

/** Build the existing real-time preview module and its playback resources in memory. */
export async function buildSharedPlayoutPreview(
  source: SharedPlayoutSource,
  signal: AbortSignal,
): Promise<ExportArtifacts> {
  const profile = getExportProfile('realtime');
  let artifacts: ExportArtifacts;
  if ('set' in source) {
    const snapshot = {
      ...source.set,
      templates: source.set.templates.map((template) => ({
        ...template,
        project: { ...template.project, authoringPrompts: undefined },
      })),
    };
    artifacts = await buildCoordinatedProjectSetArtifactsTask(snapshot, profile, signal);
    if (!artifacts.valid || !artifacts.transitionDescriptor)
      throw new Error(
        artifacts.errors.join('\n') || 'The coordinated source could not be compiled.',
      );
    const { templates, sharedInstances } = artifacts.transitionDescriptor;
    const plugins = [...templates, ...sharedInstances].flatMap(
      ({ descriptor }) => descriptor.rendererPlugins ?? [],
    );
    if (plugins.length) await useRendererPluginSettingsStore.getState().initialize();
    signal.throwIfAborted();
    assertStudioRendererPluginsAllowed(plugins);
    artifacts = await withSharedPlayoutDockThumbnails(snapshot, artifacts, signal);
  } else {
    if (source.composition.rendererPlugins?.length) {
      await awaitExportOperation(useRendererPluginSettingsStore.getState().initialize(), signal);
    }
    const project = {
      ...source.project,
      mainCompositionId: source.composition.id,
      authoringPrompts: undefined,
    };
    artifacts = buildExportArtifacts(project, source.composition, profile);
  }
  signal.throwIfAborted();
  if (!artifacts.valid)
    throw new Error(artifacts.errors.join('\n') || 'The loaded template could not be prepared.');
  return artifacts;
}

/** Send the preview bytes directly to the shared Live session. */
export async function publishSharedPlayout(
  artifacts: ExportArtifacts,
  signal: AbortSignal,
): Promise<SharedPlayoutLinks & { publicationId: string }> {
  const { manifestFileName, manifest, mainJs, resources } = artifacts;
  const response = await fetch(`${sharedPlayoutApi}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      manifestFileName,
      manifest,
      mainJs,
      resources: resources.map(({ path, data, base64 }) => ({ path, data, base64 })),
    }),
    signal,
  });
  const result = (await response.json().catch(() => null)) as Partial<
    SharedPlayoutLinks & { publicationId: string; error: string }
  > | null;
  if (!response.ok)
    throw new Error(
      typeof result?.error === 'string'
        ? result.error
        : `Shared playout publication failed (HTTP ${response.status}).`,
    );
  if (!result?.publicationId) throw new Error('The server did not confirm the shared preview.');
  return { ...browserLinks(result), publicationId: result.publicationId };
}

/** Send the latest values of a configured connection without adding a playout command. */
export async function publishSharedPlayoutFeed(
  publicationId: string,
  target: SharedPlayoutFeedTarget,
  data: Record<string, FieldValue>,
  signal?: AbortSignal,
): Promise<boolean> {
  const response = await fetch(`${sharedPlayoutApi}/feed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publicationId, target, data }),
    signal,
  });
  if (response.ok) return true;
  if (response.status === 409) return false;
  const result = (await response.json().catch(() => null)) as { error?: string } | null;
  throw new Error(
    result?.error ?? `Shared preview could not receive data (HTTP ${response.status}).`,
  );
}
