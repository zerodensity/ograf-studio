import JSZip from 'jszip';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { exportFailure } from './certifiedArtifactSave';
import {
  withExportThumbnail,
  type ExportArtifacts,
  type ExportProfile,
  type NodosPlaybackOptions,
} from '@ograf-editor/codegen';
import { certifyExportArtifacts, type OGrafCompatibilityResult } from './ografCompatibility';
import { bytesToBase64, resolveProjectSetTemplate, type ProjectSetDocument } from './projectSet';
export { buildCoordinatedProjectSetArtifacts } from './coordinatedCompile';
import {
  buildCoordinatedFileArtifactsTask,
  snapshotCoordinatedRendererPlugins,
} from './coordinatedCompileTask';
import { reviewExportFonts, type ExportFontOptions } from './exportFonts';
import type { CoordinatedCompilation } from './coordinatedCompile';
import { createCoordinatedThumbnail } from './coordinatedThumbnail';
import { awaitExportOperation } from './exportAbort';
import { generateExportZip } from './exportZip';
import { createStandaloneHtmlFile } from './offlinePreviewPackage';
import type { InstalledRendererPlugin } from './pluginSettingsStore';

export interface CertifiedCoordinatedPackage {
  artifacts: ExportArtifacts;
  compatibility: OGrafCompatibilityResult;
  blob: Blob;
  fontWarnings?: string[];
}

interface CoordinatedExportOptions extends ExportFontOptions {
  onProgress?: (stage: string) => void;
}

async function withCoordinatedChildThumbnails(
  artifacts: ExportArtifacts,
  set: ProjectSetDocument,
  rendererSnapshot: readonly InstalledRendererPlugin[],
  thumbnailFonts: CoordinatedCompilation['thumbnailFonts'],
  signal?: AbortSignal,
): Promise<ExportArtifacts> {
  const discovery = artifacts.manifest.v_ografDiscovery;
  if (discovery?.kind !== 'package')
    throw new Error('Coordinated export has no discovery catalog.');
  const { createTemplateThumbnail } = await awaitExportOperation(
    import('./templateThumbnail'),
    signal,
  );
  const mapping: Record<string, string> = Object.create(null);
  const resources = [...artifacts.resources];
  const encoder = new TextEncoder();
  for (const { id, name } of discovery.catalog.templates) {
    signal?.throwIfAborted();
    try {
      const project = resolveProjectSetTemplate(set, id);
      const addedFonts = thumbnailFonts?.get(id);
      if (addedFonts?.length)
        project.compositions
          .find((item) => item.id === project.mainCompositionId)!
          .assets.push(...addedFonts);
      const thumbnail = await createTemplateThumbnail(project, signal, rendererSnapshot);
      const bytes = new Uint8Array(await awaitExportOperation(thumbnail.arrayBuffer(), signal));
      signal?.throwIfAborted();
      const digest = bytesToHex(sha256(encoder.encode(JSON.stringify(id))));
      const path = `assets/dock-thumbnails/template-${digest}.png`;
      resources.push({ path, data: bytesToBase64(bytes), base64: true, mimeType: 'image/png' });
      mapping[id] = path;
    } catch (error) {
      signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Thumbnail for template "${name}" (${id}): ${message}`, { cause: error });
    }
  }
  return {
    ...artifacts,
    manifest: { ...artifacts.manifest, v_ografDockThumbnails: mapping },
    resources,
  };
}

/** Certifies the exact coordinated files before ZIP or standalone HTML export. */
export async function certifyCoordinatedArtifacts(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  { onProgress, signal, onFontWarnings }: CoordinatedExportOptions = {},
  includeChildThumbnails = false,
): Promise<Omit<CertifiedCoordinatedPackage, 'blob'>> {
  signal?.throwIfAborted();
  const snapshot = includeChildThumbnails ? structuredClone(set) : set;
  onProgress?.('compilation');
  let artifacts: ExportArtifacts;
  let thumbnailFonts: CoordinatedCompilation['thumbnailFonts'];
  let fontWarnings: string[] | undefined;
  let rendererSnapshot: readonly InstalledRendererPlugin[] | undefined;
  try {
    rendererSnapshot = includeChildThumbnails
      ? await snapshotCoordinatedRendererPlugins(snapshot, signal)
      : undefined;
    onProgress?.('fonts');
    ({ artifacts, thumbnailFonts, fontWarnings } = await buildCoordinatedFileArtifactsTask(
      snapshot,
      profile,
      signal,
      rendererSnapshot,
    ));
    signal?.throwIfAborted();
    if (!artifacts.valid || artifacts.errors.length) throw new Error(artifacts.errors.join(' '));
  } catch (error) {
    signal?.throwIfAborted();
    throw exportFailure(error, 'compilation');
  }
  await reviewExportFonts(fontWarnings ?? [], { signal, onFontWarnings });
  onProgress?.('thumbnail');
  try {
    signal?.throwIfAborted();
    const thumbnail = await createCoordinatedThumbnail(artifacts, signal);
    const bytes = new Uint8Array(await awaitExportOperation(thumbnail.arrayBuffer(), signal));
    signal?.throwIfAborted();
    artifacts = withExportThumbnail(artifacts, { id: artifacts.manifest.id }, bytesToBase64(bytes));
    if (rendererSnapshot)
      artifacts = await withCoordinatedChildThumbnails(
        artifacts,
        snapshot,
        rendererSnapshot,
        thumbnailFonts,
        signal,
      );
  } catch (error) {
    signal?.throwIfAborted();
    throw exportFailure(error, 'thumbnail');
  }
  onProgress?.('certification');
  let compatibility: OGrafCompatibilityResult;
  try {
    signal?.throwIfAborted();
    compatibility = await certifyExportArtifacts(artifacts, signal);
    signal?.throwIfAborted();
  } catch (error) {
    signal?.throwIfAborted();
    throw exportFailure(error, 'certification');
  }
  if (!compatibility.valid) {
    throw exportFailure(
      new Error(
        `Coordinated export blocked by OGraf compatibility gate: ${compatibility.errors.join(' ')}`,
      ),
      'certification',
    );
  }
  return { artifacts, compatibility, ...(fontWarnings?.length ? { fontWarnings } : {}) };
}

/** Certifies the exact files before packaging; does not open a file writer. */
export async function createCertifiedCoordinatedPackage(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  options: CoordinatedExportOptions = {},
): Promise<CertifiedCoordinatedPackage> {
  const result = await certifyCoordinatedArtifacts(set, profile, options, true);
  options.signal?.throwIfAborted();
  options.onProgress?.('packaging');
  options.signal?.throwIfAborted();
  const { artifacts } = result;
  const zip = new JSZip();
  zip.file(artifacts.manifestFileName, JSON.stringify(artifacts.manifest, null, 2));
  zip.file('main.js', artifacts.mainJs);
  for (const resource of artifacts.resources)
    zip.file(resource.path, resource.data, { base64: resource.base64 });
  const blob = await generateExportZip(zip, options.signal);
  options.signal?.throwIfAborted();
  return { ...result, blob };
}

/** Builds the coordinated standalone player without packaging a ZIP. */
export async function createCertifiedCoordinatedHtml(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  options: CoordinatedExportOptions & { nodosPlayback?: NodosPlaybackOptions } = {},
): Promise<CertifiedCoordinatedPackage & { fileName: string }> {
  const result = await certifyCoordinatedArtifacts(set, profile, options);
  options.signal?.throwIfAborted();
  options.onProgress?.('packaging');
  options.signal?.throwIfAborted();
  const { fileName, blob } = createStandaloneHtmlFile(
    result.artifacts,
    profile?.fileNameSuffix,
    options.nodosPlayback,
  );
  options.signal?.throwIfAborted();
  return { ...result, blob, fileName };
}
