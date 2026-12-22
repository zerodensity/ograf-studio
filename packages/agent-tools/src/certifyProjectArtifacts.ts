import {
  buildExportArtifactsWithRuntime,
  resolveStudioRendererProject,
  validatePackageLayout,
  withExportThumbnail,
  type ExportArtifacts,
  type ExportProfile,
} from '@ograf-editor/codegen';
import type { Composition, Project } from '@ograf-editor/scene-model';
import type { EditorBridgePort } from './ports';

export function mainComposition(project: Project): Composition {
  const composition = project.compositions.find((item) => item.id === project.mainCompositionId);
  if (!composition)
    throw new Error('mainCompositionId does not reference an existing composition.');
  return composition;
}

function checked(artifacts: ExportArtifacts) {
  const errors = [...artifacts.errors, ...validatePackageLayout(artifacts)];
  if (errors.length > 0) throw new Error(`OGraf certification failed:\n${errors.join('\n')}`);
  return artifacts;
}

/** Compile on the server, certify in the editor, return only the exact verified package. */
export async function certifyProjectArtifacts(
  project: Project,
  runtime: string,
  bridge: Pick<EditorBridgePort, 'certify'>,
  profile?: ExportProfile,
  thumbnail?: () => Promise<string>,
) {
  const build = (source: Project) =>
    checked(buildExportArtifactsWithRuntime(source, mainComposition(source), runtime, profile));
  let artifacts = build(project);
  const png = await thumbnail?.();
  if (png !== undefined) artifacts = checked(withExportThumbnail(artifacts, project, png));
  let certification = await bridge.certify(artifacts);
  if (!certification.valid && certification.rendererCandidates?.length) {
    // Only the editor owns the installed catalog. Validate every candidate against the saved
    // chart before using it. One retry also fails closed if the installation changes mid-flight.
    const local = resolveStudioRendererProject(project, certification.rendererCandidates);
    if (local !== project) {
      artifacts = build(local);
      if (png !== undefined) artifacts = checked(withExportThumbnail(artifacts, local, png));
      certification = await bridge.certify(artifacts);
    }
  }
  if (!certification.valid) {
    throw new Error(`OGraf certification failed:\n${certification.errors.join('\n')}`);
  }
  return { artifacts, certification };
}
