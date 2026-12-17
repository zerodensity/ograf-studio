import graphicRuntimeSource from '@ograf-editor/ograf-runtime/dist/graphic-runtime.js?raw';
import {
  buildCoordinatedExportArtifactsWithRuntime,
  resolveExportFonts,
  type CoordinatedExportInput,
  type ExportArtifacts,
  type ExportProfile,
} from '@ograf-editor/codegen';
import { createComposition, type Asset } from '@ograf-editor/scene-model';
import { componentLibraryFromTemplates } from './componentSetLibrary';
import type { InstalledStudioPlugin } from './pluginSettingsStore';
import { resolveProjectSetTemplate, type ProjectSetDocument } from './projectSet';
import {
  resolveStudioRendererComponent,
  resolveStudioRendererProject,
} from './studioRendererResolution';

function coordinatedInput(
  set: ProjectSetDocument,
  installed: readonly InstalledStudioPlugin[],
): CoordinatedExportInput {
  const snapshot = structuredClone(set);
  if (!snapshot.transitionLogic)
    throw new Error('Set up and apply playout transitions before exporting a coordinated package.');
  if (!snapshot.templates.length) throw new Error('Insert a template before exporting this set.');
  return {
    id: snapshot.id,
    outputLayer: snapshot.outputLayer,
    name: snapshot.name,
    nodosTextureSlotLabels: snapshot.nodosTextureSlotLabels,
    definition: snapshot.transitionLogic,
    templates: snapshot.templates.map((template) => ({
      id: template.id,
      name: template.name,
      project: resolveStudioRendererProject(
        resolveProjectSetTemplate(snapshot, template.id),
        installed,
      ),
    })),
    componentAssets: componentLibraryFromTemplates(snapshot).map((component) =>
      resolveStudioRendererComponent(component, installed),
    ),
  };
}

/** Preview and publication stay synchronous and never initiate font downloads. */
export function buildCoordinatedProjectSetArtifacts(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  installed: readonly InstalledStudioPlugin[] = [],
): ExportArtifacts {
  return buildCoordinatedExportArtifactsWithRuntime(
    coordinatedInput(set, installed),
    graphicRuntimeSource,
    profile,
  );
}

export interface CoordinatedCompilation {
  artifacts: ExportArtifacts;
  fontWarnings?: string[];
  thumbnailFonts?: Map<string, Asset[]>;
}

/** Resolve the actual exported scenes, including shared components that have no child layer. */
export async function buildCoordinatedFileArtifacts(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  installed: readonly InstalledStudioPlugin[] = [],
  signal?: AbortSignal,
): Promise<CoordinatedCompilation> {
  const input = coordinatedInput(set, installed);
  const referenced = new Set(input.definition.states.map((state) => state.templateId));
  const children = input.templates
    .filter(({ id }) => referenced.has(id))
    .map(({ id, project }) => {
      const composition = project.compositions.find((c) => c.id === project.mainCompositionId);
      if (!composition) throw new Error(`Template "${project.name}" has no main composition.`);
      return { id, composition, assetCount: composition.assets.length };
    });
  const shared = new Set(
    input.definition.sharedInstances.map((instance) => instance.componentAssetId),
  );
  const components = input.componentAssets
    .filter(({ id }) => shared.has(id))
    .map((component) =>
      createComposition({
        id: component.id,
        name: component.name,
        layers: component.layers,
        dataFields: component.dataFields,
        assets: (component.resources ??= []),
        rendererPlugins: component.context?.rendererPlugins,
        ...(component.context?.designSystem
          ? { designSystem: component.context.designSystem }
          : {}),
      }),
    );
  const fontWarnings = await resolveExportFonts(
    [...children.map(({ composition }) => composition), ...components],
    { signal, shareEmbedded: true },
  );
  signal?.throwIfAborted();
  // Child thumbnails are captured outside the worker. Return just the new faces, not the projects.
  const thumbnailFonts = new Map<string, Asset[]>();
  for (const { id, composition, assetCount } of children)
    if (composition.assets.length > assetCount)
      thumbnailFonts.set(id, composition.assets.slice(assetCount));
  return {
    artifacts: buildCoordinatedExportArtifactsWithRuntime(input, graphicRuntimeSource, profile),
    fontWarnings,
    thumbnailFonts,
  };
}
