import type { Asset, Composition } from '@ograf-editor/scene-model';
import { GOOGLE_FONT_DIRECTORIES, GOOGLE_FONTS_REVISION } from './googleFontCatalog';
import { collectExportFontUsage, fontAssetCovers, type ExportFontUse } from './exportFontUsage';

const licenses = {
  ofl: ['OFL.txt', 'SIL Open Font License 1.1'],
  apache: ['LICENSE.txt', 'Apache License 2.0'],
  ufl: ['UFL.txt', 'Ubuntu Font Licence 1.0'],
} as const;
type License = keyof typeof licenses;
const directories = new Map<string, License>();
for (const key of Object.keys(licenses) as License[]) {
  for (const id of GOOGLE_FONT_DIRECTORIES[key].split(/\s+/)) directories.set(id, key);
}

interface FontFile {
  filename: string;
  style: ExportFontUse['style'];
  min: number;
  max: number;
}

// Only read the face records and weight axis of the pinned Google Fonts metadata.
function fontFiles(metadata: string, family: string): FontFile[] {
  if (metadata.match(/^name: "([^"]+)"/m)?.[1]?.toLowerCase() !== family.toLowerCase()) return [];
  const axis = metadata.match(
    /^axes \{\s+tag: "wght"\s+min_value: ([\d.]+)\s+max_value: ([\d.]+)/m,
  );
  const files: FontFile[] = [];
  for (const [record] of metadata.matchAll(/^fonts \{[^}]*\}/gm)) {
    const filename = record.match(/\sfilename: "([\w.,+[\] -]+\.ttf)"/)?.[1];
    const style = record.match(/\sstyle: "(normal|italic)"/)?.[1];
    if (!filename || (style !== 'normal' && style !== 'italic')) continue;
    const weight = Number(record.match(/\sweight: (\d+)/)?.[1]);
    const variable = axis && filename.includes('wght');
    // Studio accepts CSS hundred-step descriptors from 100 through 900.
    const min = variable ? Math.max(100, Math.ceil(Number(axis[1]) / 100) * 100) : weight;
    const max = variable ? Math.min(900, Math.floor(Number(axis[2]) / 100) * 100) : weight;
    if (min >= 100 && min <= max && max <= 900 && min % 100 === 0 && max % 100 === 0)
      files.push({ filename, style, min, max });
  }
  return files;
}

async function download(url: string, limit: number, signal: AbortSignal): Promise<Uint8Array> {
  signal.throwIfAborted();
  if (limit <= 0) throw new Error('Download budget exhausted');
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal,
  });
  if (!response.ok || !response.body) throw new Error('Unavailable Google Fonts resource');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Font resource exceeds size limit');
    }
    chunks.push(value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function fontUri(bytes: Uint8Array): string {
  // A fetch can return an HTML error page with HTTP 200. Check the sfnt header and table bounds.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tables = view.getUint16(4);
  if (view.getUint32(0) !== 0x00010000 || !tables || 12 + tables * 16 > bytes.length)
    throw new Error('Invalid TrueType font');
  for (let i = 12; i < 12 + tables * 16; i += 16) {
    if (view.getUint32(i + 8) + view.getUint32(i + 12) > bytes.length)
      throw new Error('Incomplete font');
  }
  let data = 'data:font/ttf;base64,';
  for (let i = 0; i < bytes.length; i += 0x6000)
    data += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
  return data;
}

interface Request {
  composition: Composition;
  use: ExportFontUse;
}

function appendFont(composition: Composition, asset: Asset) {
  if (
    composition.assets.some((a) => a.dataUri === asset.dataUri && a.fontFamily === asset.fontFamily)
  )
    return;
  let id = asset.id;
  for (let i = 2; composition.assets.some((a) => a.id === id); i++) id = `${asset.id}-${i}`;
  composition.assets.push({ ...asset, id });
}

/** Prepare only disposable export snapshots. The original project stays editable and unchanged. */
export async function resolveExportFonts(
  compositions: readonly Composition[],
  options: { signal?: AbortSignal; shareEmbedded?: boolean } = {},
): Promise<string[]> {
  const { signal } = options;
  signal?.throwIfAborted();
  const problems = new Set<string>();
  const pending = new Map<string, Request[]>();
  // Coordinated children share a document. Respect the designer's own faces
  // across the whole set, even when only one child owns the imported file.
  const shared = options.shareEmbedded
    ? compositions.flatMap((c) => c.assets.filter((a) => a.kind === 'font'))
    : undefined;
  const warn = (use: ExportFontUse, problem: string) => {
    problems.add(`${use.family} (${use.weight} ${use.style}) — ${problem}`);
  };
  for (const composition of compositions) {
    for (const use of collectExportFontUsage(composition)) {
      if (composition.assets.some((asset) => fontAssetCovers(asset, use))) continue;
      const fonts = shared ?? composition.assets;
      const matching = shared?.filter((asset) => fontAssetCovers(asset, use)) ?? [];
      if (matching.length && matching.every((asset) => asset.dataUri === matching[0]!.dataUri)) {
        appendFont(composition, matching[0]!);
        continue;
      }
      if (
        fonts.some(
          (asset) =>
            asset.kind === 'font' &&
            asset.fontFamily?.trim().toLowerCase() === use.family.toLowerCase(),
        )
      ) {
        warn(use, 'This style or weight is missing from the embedded family.');
        continue;
      }
      const family = use.family.toLowerCase();
      const requests = pending.get(family) ?? [];
      requests.push({ composition, use });
      pending.set(family, requests);
    }
  }
  if (!pending.size) return [...problems];
  const timeout = AbortSignal.timeout(15000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = 64 * 1024 * 1024;
  for (const [family, requests] of pending) {
    signal?.throwIfAborted();
    const id = family.replace(/[ -]/g, '');
    const license = directories.get(id);
    if (!license) {
      for (const { use } of requests) warn(use, 'No embedded file or matching Google Font.');
      continue;
    }
    const base = `https://raw.githubusercontent.com/google/fonts/${GOOGLE_FONTS_REVISION}/${license}/${id}/`;
    const [licenseFile, licenseName] = licenses[license];
    const licenseUrl = base + licenseFile;
    try {
      const metadata = decoder.decode(await download(base + 'METADATA.pb', 256 * 1024, stop));
      const files = fontFiles(metadata, family);
      const faces = new Map<FontFile, Request[]>();
      for (const request of requests) {
        const { use } = request;
        const match = files.find(
          (file) => file.style === use.style && file.min <= use.weight && file.max >= use.weight,
        );
        if (!match) {
          warn(use, 'Google Fonts has no matching face.');
          continue;
        }
        const list = faces.get(match) ?? [];
        list.push(request);
        faces.set(match, list);
      }
      if (!faces.size) continue;
      const licenseText = decoder.decode(await download(licenseUrl, 128 * 1024, stop));
      if (
        !/open font licen[cs]e|apache license|ubuntu font licen[cs]e/i.test(licenseText) ||
        /^\s*</.test(licenseText)
      )
        throw new Error('Missing font license');
      for (const [file, targets] of faces) {
        try {
          const bytes = await download(
            base + encodeURIComponent(file.filename),
            Math.min(remaining, 24 * 1024 * 1024),
            stop,
          );
          const dataUri = fontUri(bytes);
          remaining -= bytes.byteLength;
          const asset: Asset = {
            id: `google-${id}-${file.style}-${file.min}-${file.max}`,
            name: file.filename,
            originalFileName: file.filename,
            kind: 'font',
            mimeType: 'font/ttf',
            dataUri,
            byteSize: bytes.byteLength,
            fontFamily: targets[0]!.use.family,
            fontStyle: file.style,
            fontWeight: file.min === file.max ? String(file.min) : `${file.min} ${file.max}`,
            licenseName,
            licenseUrl,
            licenseText,
          };
          for (const { composition } of targets) appendFont(composition, asset);
        } catch {
          signal?.throwIfAborted();
          for (const { use } of targets) warn(use, 'Could not download a valid font file.');
        }
      }
    } catch {
      signal?.throwIfAborted();
      for (const { use } of requests)
        warn(use, 'Could not load the Google Fonts metadata or license.');
    }
  }
  signal?.throwIfAborted();
  return [...problems];
}
