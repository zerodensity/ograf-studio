import type { ExportArtifacts, PackagedDockThumbnail } from '@ograf-editor/codegen';
import { awaitExportOperation } from './exportAbort';

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  css: 'text/css',
  txt: 'text/plain',
};

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];

function resourceBytes(resource: ExportArtifacts['resources'][number]): Uint8Array<ArrayBuffer> {
  return resource.base64
    ? Uint8Array.from(atob(resource.data), (character) => character.charCodeAt(0))
    : new TextEncoder().encode(resource.data);
}

/** Perform real PNG decoding before any imported graphic code can run. */
export async function decodePackagedDockThumbnails(
  thumbnails: PackagedDockThumbnail[],
  signal?: AbortSignal,
): Promise<string[]> {
  const errors: string[] = [];
  const readableByPath = new Map<string, boolean>();
  for (const { label, resource } of thumbnails) {
    signal?.throwIfAborted();
    let readable = readableByPath.get(resource.path);
    if (readable === undefined) {
      try {
        const bytes = resourceBytes(resource);
        if (!pngSignature.every((byte, index) => bytes[index] === byte))
          throw new Error('Invalid PNG signature.');
        const png = new Blob([bytes], { type: 'image/png' });
        // Close the decoded bitmap even if the export was cancelled while decoding.
        await awaitExportOperation(
          createImageBitmap(png).then((bitmap) => bitmap.close()),
          signal,
        );
        readable = true;
      } catch {
        signal?.throwIfAborted();
        readable = false;
      }
      readableByPath.set(resource.path, readable);
    }
    if (!readable) errors.push(`${label} is not a readable PNG at "${resource.path}".`);
  }
  return errors;
}

/** Serve exactly the bytes the ZIP writer receives, with no access to editable source assets. */
export function createCertificationResourceUrls(
  resources: ExportArtifacts['resources'],
  objectUrls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL,
): { urls: Record<string, string>; dispose: () => void } {
  const created: string[] = [];
  const dispose = () => {
    for (const url of created.splice(0)) objectUrls.revokeObjectURL(url);
  };
  try {
    const urls = Object.fromEntries(
      resources.map((resource) => {
        const bytes = resourceBytes(resource);
        const extension = resource.path.split('.').at(-1)?.toLowerCase() ?? '';
        const type =
          resource.mimeType ?? MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
        const url = objectUrls.createObjectURL(new Blob([bytes], { type }));
        created.push(url);
        return [resource.path, url];
      }),
    );
    return { urls, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
