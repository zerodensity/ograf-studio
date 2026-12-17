import type { ExportArtifacts } from '@ograf-editor/codegen';
import { awaitExportOperation } from './exportAbort';
import { createPreviewThumbnailQueue } from './previewThumbnailQueue';
import {
  isPreviewPresentationFullscreen,
  subscribePreviewPresentationFullscreen,
} from './previewPresentationStore';
import { resolveProjectSetTemplate, type ProjectSetDocument } from './projectSet';
import { createTemplateThumbnail } from './templateThumbnail';

const thumbnails = createPreviewThumbnailQueue<Blob>();
const revisionKeys = new WeakMap<ProjectSetDocument, Map<string, object>>();
const MAX_THUMBNAIL_BYTES = 256 * 1024;
// Optional previews must not make an otherwise publishable package exceed the Live host limits.
const MAX_PUBLICATION_BYTES = 32 * 1024 * 1024;
const MAX_PUBLICATION_RESOURCES = 1024;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength;

function revisionKey(set: ProjectSetDocument, templateId: string): object {
  let keys = revisionKeys.get(set);
  if (!keys) revisionKeys.set(set, (keys = new Map()));
  let key = keys.get(templateId);
  if (!key) keys.set(templateId, (key = {}));
  return key;
}

async function capture(set: ProjectSetDocument, templateId: string, signal: AbortSignal) {
  if (isPreviewPresentationFullscreen()) return undefined;
  const lease = thumbnails.acquire(revisionKey(set, templateId), () =>
    createTemplateThumbnail(resolveProjectSetTemplate(set, templateId)),
  );
  let yieldToPresentation!: () => void;
  const presented = new Promise<undefined>((resolve) => {
    yieldToPresentation = () => {
      if (isPreviewPresentationFullscreen()) resolve(undefined);
    };
  });
  const unsubscribe = subscribePreviewPresentationFullscreen(yieldToPresentation);
  try {
    yieldToPresentation();
    return await awaitExportOperation(Promise.race([lease.result, presented]), signal);
  } finally {
    unsubscribe();
    lease.release();
  }
}

function resourceBytes(resource: ExportArtifacts['resources'][number]): number {
  const bytes = resource.base64
    ? Math.floor((resource.data.length * 3) / 4) -
      (resource.data.endsWith('==') ? 2 : resource.data.endsWith('=') ? 1 : 0)
    : utf8Bytes(resource.data);
  return utf8Bytes(resource.path) + bytes;
}

async function pngBase64(blob: Blob, signal: AbortSignal): Promise<string> {
  if (!blob.size || blob.size > MAX_THUMBNAIL_BYTES)
    throw new Error('The rendered PNG exceeds the 256 KiB dock thumbnail limit.');
  const bytes = new Uint8Array(await awaitExportOperation(blob.arrayBuffer(), signal));
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte))
    throw new Error('The thumbnail renderer did not return PNG data.');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function capturePublishedTemplateThumbnail(
  set: ProjectSetDocument,
  templateId: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  signal.throwIfAborted();
  const blob = await capture(set, templateId, signal);
  return blob ? pngBase64(blob, signal) : undefined;
}

/** Add static previews to this exact compiled publication without changing its runtime or source. */
export async function withSharedPlayoutDockThumbnails(
  set: ProjectSetDocument,
  artifacts: ExportArtifacts,
  signal: AbortSignal,
): Promise<ExportArtifacts> {
  signal.throwIfAborted();
  const discovery = artifacts.manifest.v_ografDiscovery;
  if (discovery?.kind !== 'package' || isPreviewPresentationFullscreen()) return artifacts;
  const sourceIds = new Set(set.templates.map((template) => template.id));
  const playable = new Set(discovery.catalog.states.map((state) => state.templateId));
  const candidates = [
    ...new Map(discovery.catalog.templates.map((template) => [template.id, template])).values(),
  ].filter((template) => sourceIds.has(template.id) && playable.has(template.id));
  if (!candidates.length) return artifacts;

  const paths = new Set(artifacts.resources.map((resource) => resource.path));
  const resources = [...artifacts.resources];
  const pngPaths = new Map(
    resources
      .filter(
        (resource) =>
          resource.base64 &&
          /^assets\/dock-thumbnails\/[a-z0-9][a-z0-9_-]*\.png$/i.test(resource.path),
      )
      .map((resource) => [resource.data, resource.path]),
  );
  const mapping: Record<string, string> = Object.create(null);
  let sequence = 0;
  const fixedBytes =
    utf8Bytes(artifacts.manifestFileName) + utf8Bytes('main.js') + utf8Bytes(artifacts.mainJs);
  let packagedBytes = resources.reduce((bytes, resource) => bytes + resourceBytes(resource), 0);
  for (const template of candidates) {
    signal.throwIfAborted();
    if (isPreviewPresentationFullscreen()) break;
    if (resources.length >= MAX_PUBLICATION_RESOURCES) break;
    try {
      const blob = await capture(set, template.id, signal);
      signal.throwIfAborted();
      if (!blob) continue;
      const data = await pngBase64(blob, signal);
      signal.throwIfAborted();
      let path = pngPaths.get(data);
      let resource: ExportArtifacts['resources'][number] | undefined;
      if (!path) {
        do path = `assets/dock-thumbnails/template-${++sequence}.png`;
        while (paths.has(path));
        resource = { path, data, base64: true, mimeType: 'image/png' };
      }
      const nextMapping = { ...mapping, [template.id]: path };
      const manifestBytes = utf8Bytes(
        JSON.stringify({ ...artifacts.manifest, v_ografDockThumbnails: nextMapping }, null, 2),
      );
      const addedBytes = resource ? resourceBytes(resource) : 0;
      if (fixedBytes + manifestBytes + packagedBytes + addedBytes > MAX_PUBLICATION_BYTES)
        throw new Error('The dock thumbnail would exceed the Live publication size limit.');
      mapping[template.id] = path;
      if (resource) {
        resources.push(resource);
        paths.add(path);
        pngPaths.set(data, path);
        packagedBytes += addedBytes;
      }
    } catch (cause) {
      signal.throwIfAborted();
      console.warn(
        `Dock thumbnail for "${template.name}" is unavailable; its name remains selectable.`,
        cause,
      );
    }
  }
  signal.throwIfAborted();
  return Object.keys(mapping).length
    ? {
        ...artifacts,
        manifest: { ...artifacts.manifest, v_ografDockThumbnails: mapping },
        resources,
      }
    : artifacts;
}
