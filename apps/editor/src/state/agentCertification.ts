import type { ExportArtifacts } from '@ograf-editor/codegen';
import type { StudioPluginSnapshot } from '@ograf-editor/scene-model';
import { certifyExportArtifacts } from './ografCompatibility';
import { rendererPluginAllowed, useRendererPluginSettingsStore } from './pluginSettingsStore';
import { createChartRendererResolver } from './studioRendererResolution';

/**
 * An agent submits compiled artifacts, whereas the UI can resolve chart pins before compilation.
 * Return verified alternatives only on a failed check. Never certify one bundle for another one.
 */
export async function certifyAgentArtifacts(artifacts: ExportArtifacts) {
  const result = await certifyExportArtifacts(artifacts);
  const descriptor = artifacts.descriptor;
  const saved = descriptor?.rendererPlugins;
  if (result.valid || !descriptor || !saved?.length || saved.every(rendererPluginAllowed)) {
    return result;
  }
  const { installed } = useRendererPluginSettingsStore.getState();
  const resolve = createChartRendererResolver(installed);
  const selected = new Set<StudioPluginSnapshot>();
  for (const { element } of [
    ...descriptor.layers,
    ...(descriptor.collections ?? []).flatMap((entry) => entry.prototypeLayers),
  ]) {
    if (element.type !== 'chart') continue;
    const local = resolve(element, saved);
    if (!local || !rendererPluginAllowed(local)) return result;
    selected.add(local);
  }
  const rendererCandidates = installed.filter((entry) => selected.has(entry.snapshot));
  return rendererCandidates.length ? { ...result, rendererCandidates } : result;
}
