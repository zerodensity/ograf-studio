import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createDefaultTransform,
  createLayerKeyframe,
  createLayerOfKind,
  createProject,
  type Project,
} from '@ograf-editor/scene-model';
import { createTransitionLogicNewsExample } from '../examples/transitionLogicNews';
import { addProjectSetTemplate, createProjectSet } from './projectSet';
import { buildNodosPreset, prepareProjectExportFiles } from './exportPackage';
import { prepareProjectSetExportFiles } from './projectSetExport';
import {
  buildCoordinatedProjectSetArtifacts,
  createCertifiedCoordinatedPackage,
} from './coordinatedExport';

const mocks = vi.hoisted(() => ({ thumbnail: vi.fn(), certify: vi.fn() }));
vi.mock('./templateThumbnail', () => ({ createTemplateThumbnail: mocks.thumbnail }));
vi.mock('./coordinatedThumbnail', () => ({ createCoordinatedThumbnail: mocks.thumbnail }));
vi.mock('./ografCompatibility', async (original) => ({
  ...(await original<typeof import('./ografCompatibility')>()),
  certifyExportArtifacts: mocks.certify,
}));

const bytes = readFileSync(new URL('../assets/font-library/oswald.ttf', import.meta.url));
const notice = readFileSync(
  new URL('../assets/font-library/oswald-OFL.txt', import.meta.url),
  'utf8',
);
const source = vi.fn(async (url: string) => {
  if (url.endsWith('/METADATA.pb'))
    return new Response(
      'name: "Oswald"\nfonts {\n  style: "normal"\n  weight: 400\n  filename: "Oswald-Regular.ttf"\n}',
    );
  if (url.endsWith('/OFL.txt')) return new Response(notice);
  if (url.endsWith('.ttf')) return new Response(new Uint8Array(bytes));
  throw new Error('Unexpected request');
});
const text = (family = 'Oswald') => {
  const layer = createLayerOfKind('text');
  if (layer.element.type !== 'text') throw new Error('Expected text');
  layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
  layer.element.fontFamily = family;
  layer.element.fontWeight = 400;
  return layer;
};

function project(name: string) {
  const result = createProject({ name });
  result.compositions[0]!.layers.push(text());
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', source);
  mocks.thumbnail.mockResolvedValue(new Blob([new Uint8Array([1])]));
  mocks.certify.mockResolvedValue({ valid: true, errors: [], checks: [] });
});
afterEach(() => vi.unstubAllGlobals());

it('resolves once before thumbnail and certification for both files, leaving the editor unchanged', async () => {
  const p = project('Test');
  const c = p.compositions[0]!;
  const before = structuredClone(p);
  const files = await prepareProjectExportFiles(p, c, undefined, { format: 'both' });
  const zip = await JSZip.loadAsync(await files[0]!.blob.arrayBuffer());
  const path = zip.file(/\.ttf$/)[0]!;
  expect((await path.async('nodebuffer')).equals(bytes)).toBe(true);
  expect(await zip.file(/google-.*LICENSE\.txt$/)[0]!.async('string')).toBe(notice);
  expect(await files[1]!.blob.text()).toContain(bytes.toString('base64'));
  expect(source).toHaveBeenCalledTimes(3);
  expect(mocks.thumbnail.mock.calls[0]![0].compositions[0].assets[0].fontFamily).toBe('Oswald');
  expect(mocks.certify.mock.calls[0]![0].descriptor.fonts[0].source).toBe(path.name);
  expect(p).toEqual(before);
});

it('reports missing fonts before any thumbnail or certification and propagates cancellation', async () => {
  const p = project('Test');
  const c = p.compositions[0]!;
  c.layers = [text('Private Family')];
  const cancel = new AbortController();
  const onFontWarnings = vi.fn(async () => cancel.abort());
  await expect(
    prepareProjectExportFiles(p, c, undefined, {
      format: 'html',
      signal: cancel.signal,
      onFontWarnings,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(onFontWarnings).toHaveBeenCalledWith([expect.stringContaining('Private Family')]);
  expect(mocks.certify).not.toHaveBeenCalled();
  expect(mocks.thumbnail).not.toHaveBeenCalled();
  expect(source).not.toHaveBeenCalled();
});

it('resolves an independent batch once, with a font in each child ZIP', async () => {
  const set = addProjectSetTemplate(createProjectSet('Test', project('A')), project('B'));
  const before = structuredClone(set);
  const files = await prepareProjectSetExportFiles(set, undefined, { format: 'zip' });
  const outer = await JSZip.loadAsync(await files[0]!.blob.arrayBuffer());
  const children = outer.file(/\.ograf\.zip$/);
  expect(children).toHaveLength(2);
  for (const child of children) {
    const zip = await JSZip.loadAsync(await child.async('uint8array'));
    expect(zip.file(/\.ttf$/)).toHaveLength(1);
  }
  expect(source).toHaveBeenCalledTimes(3);
  expect(set).toEqual(before);
});

it('resolves used shared components and children, skips unreferenced templates and leaves preview offline', async () => {
  const set = addProjectSetTemplate(
    createTransitionLogicNewsExample(),
    createProject({ name: 'Unreferenced' }),
  );
  set.templates.at(-1)!.project.compositions[0]!.layers.push(text('Unused private family'));
  set.templates[0]!.project.compositions[0]!.layers.push(text());
  const sharedId = set.transitionLogic!.sharedInstances[0]!.componentAssetId;
  set.componentAssets!.find((a) => a.id === sharedId)!.layers.push(text());
  const before = structuredClone(set);
  buildCoordinatedProjectSetArtifacts(set);
  expect(source).not.toHaveBeenCalled();
  const review = vi.fn(async () => {
    expect(mocks.certify).not.toHaveBeenCalled();
  });
  const result = await createCertifiedCoordinatedPackage(set, undefined, {
    onFontWarnings: review,
  });
  const descriptor = result.artifacts.transitionDescriptor!;
  const font = descriptor.templates[0]!.descriptor.fonts![0]!;
  expect(font.family).toBe('Oswald');
  expect(descriptor.sharedInstances[0]!.descriptor.fonts).toContainEqual(font);
  expect(
    (mocks.thumbnail.mock.calls[1]![0] as Project).compositions[0]!.assets.some(
      (a) => a.fontFamily === 'Oswald',
    ),
  ).toBe(true);
  expect(source).toHaveBeenCalledTimes(3);
  expect(review).toHaveBeenCalledOnce();
  expect(JSON.stringify(result.fontWarnings)).not.toContain('Unused private family');
  expect(set).toEqual(before);
});

it('allows cancellation or continuing with unresolved faces before coordinated HTML certification', async () => {
  const set = createTransitionLogicNewsExample();
  set.templates[0]!.project.compositions[0]!.layers.push(text('Private Family'));
  const cancel = new AbortController();
  const review = vi.fn(async (warnings: string[]) => {
    expect(warnings).toContainEqual(expect.stringContaining('Private Family'));
    expect(mocks.thumbnail).not.toHaveBeenCalled();
    expect(mocks.certify).not.toHaveBeenCalled();
    if (!cancel.signal.aborted) cancel.abort();
  });
  await expect(
    prepareProjectSetExportFiles(set, undefined, {
      format: 'html',
      signal: cancel.signal,
      onFontWarnings: review,
    }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  const files = await prepareProjectSetExportFiles(set, undefined, {
    format: 'html',
    onFontWarnings: review,
  });
  expect(review).toHaveBeenCalledTimes(2);
  expect(files[0]?.format).toBe('html');
  expect(mocks.certify).toHaveBeenCalledOnce();
});

it('does not initiate font requests when automatically preparing Nodos presets', async () => {
  const p = project('Test');
  await buildNodosPreset(p, p.compositions[0]!, { displayName: 'Test', category: 'OGraf' });
  expect(source).not.toHaveBeenCalled();
});
