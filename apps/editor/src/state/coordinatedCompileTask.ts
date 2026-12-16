import type { ExportArtifacts, ExportProfile } from '@ograf-editor/codegen';
import type { ProjectSetDocument } from './projectSet';
import {
  buildCoordinatedProjectSetArtifacts,
  buildCoordinatedFileArtifacts,
  type CoordinatedCompilation,
} from './coordinatedCompile';
import { awaitExportOperation } from './exportAbort';
import {
  isInstalledChartPlugin,
  useRendererPluginSettingsStore,
  type InstalledRendererPlugin,
} from './pluginSettingsStore';

export function snapshotCoordinatedRendererPlugins(
  set: ProjectSetDocument,
  signal?: AbortSignal,
): InstalledRendererPlugin[] | Promise<InstalledRendererPlugin[]> {
  signal?.throwIfAborted();
  const savedRenderers = [
    ...(set.componentAssets ?? []).flatMap((asset) => asset.context?.rendererPlugins ?? []),
    ...set.templates.flatMap(({ project }) =>
      project.compositions.flatMap((composition) => [
        ...(composition.rendererPlugins ?? []),
        ...(composition.components ?? []).flatMap(
          (component) => component.context?.rendererPlugins ?? [],
        ),
      ]),
    ),
  ];
  if (!savedRenderers.length) return [];
  return awaitExportOperation(useRendererPluginSettingsStore.getState().initialize(), signal).then(
    () => {
      signal?.throwIfAborted();
      return useRendererPluginSettingsStore
        .getState()
        .installed.filter(isInstalledChartPlugin)
        .filter(
          ({ enabled, trusted, snapshot }) =>
            enabled &&
            trusted &&
            savedRenderers.some(
              (saved) =>
                saved?.manifest?.id === snapshot.manifest.id &&
                saved.manifest.version === snapshot.manifest.version,
            ),
        );
    },
  );
}

export async function buildCoordinatedProjectSetArtifactsTask(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  signal?: AbortSignal,
  rendererSnapshot?: readonly InstalledRendererPlugin[],
): Promise<ExportArtifacts> {
  return (await compileTask(set, profile, signal, rendererSnapshot, false)).artifacts;
}

export function buildCoordinatedFileArtifactsTask(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  signal?: AbortSignal,
  rendererSnapshot?: readonly InstalledRendererPlugin[],
): Promise<CoordinatedCompilation> {
  return compileTask(set, profile, signal, rendererSnapshot, true);
}

async function compileTask(
  set: ProjectSetDocument,
  profile: ExportProfile | undefined,
  signal: AbortSignal | undefined,
  rendererSnapshot: readonly InstalledRendererPlugin[] | undefined,
  forExport: boolean,
): Promise<CoordinatedCompilation> {
  signal?.throwIfAborted();
  const plugins = rendererSnapshot ?? snapshotCoordinatedRendererPlugins(set, signal);
  const installed = plugins instanceof Promise ? await plugins : plugins;
  const compileOnMainThread = () => {
    signal?.throwIfAborted();
    if (forExport) return buildCoordinatedFileArtifacts(set, profile, installed, signal);
    const artifacts = installed.length
      ? buildCoordinatedProjectSetArtifacts(set, profile, installed)
      : buildCoordinatedProjectSetArtifacts(set, profile);
    signal?.throwIfAborted();
    return { artifacts };
  };
  if (typeof Worker === 'undefined') return compileOnMainThread();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./coordinatedCompile.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return compileOnMainThread();
  }
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (result: { error: unknown } | CoordinatedCompilation) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      if ('error' in result) reject(result.error);
      else resolve(result);
    };
    const cancel = () => finish({ error: signal!.reason });
    const timeout = setTimeout(
      () =>
        finish({
          error: new Error(
            'Coordinated preview compilation exceeded two minutes. The source is preserved.',
          ),
        }),
      120_000,
    );
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) =>
      finish({ error: new Error(event.message || 'Coordinated preview compiler failed.') });
    worker.onmessageerror = () =>
      finish({ error: new Error('Could not read coordinated preview compilation.') });
    worker.onmessage = (event) => {
      if (done) return;
      if (event.data.type === 'error') finish({ error: new Error(event.data.message) });
      else if (event.data.type === 'complete') finish(event.data);
    };
    if (signal?.aborted) {
      cancel();
      return;
    }
    try {
      worker.postMessage({
        set,
        profile,
        ...(installed.length ? { installed } : {}),
        ...(forExport ? { forExport: true } : {}),
      });
    } catch (cause) {
      finish({ error: cause instanceof Error ? cause : new Error(String(cause)) });
    }
  });
}
