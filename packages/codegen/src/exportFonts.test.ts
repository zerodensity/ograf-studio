import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createAsset,
  createComposition,
  createDefaultTransform,
  createLayerKeyframe,
  createLayerOfKind,
  createProject,
  type Asset,
} from '@ograf-editor/scene-model';
import { buildExportArtifactsWithRuntime } from './buildExportArtifacts';
import { buildOfflinePreviewHtml } from './offlinePreview';
import { resolveExportFonts } from './exportFonts';

// Use an existing redistributable font as an offline binary fixture.
const bytes = readFileSync(
  new URL('../../../apps/editor/src/assets/font-library/inter.ttf', import.meta.url),
);
const license = readFileSync(
  new URL('../../../apps/editor/src/assets/font-library/inter-OFL.txt', import.meta.url),
  'utf8',
);
const meta = `name: "Inter"
fonts {
  style: "normal"
  weight: 400
  filename: "Inter[opsz,wght].ttf"
}
fonts {
  style: "italic"
  weight: 700
  filename: "Inter-BoldItalic.ttf"
}
axes {
  tag: "opsz"
  min_value: 14.0
  max_value: 32.0
}
axes {
  tag: "wght"
  min_value: 100.0
  max_value: 900.0
}`;

function text(family = 'Inter', weight = 400) {
  const layer = createLayerOfKind('text');
  if (layer.element.type !== 'text') throw new Error('Expected text');
  layer.keyframes = [createLayerKeyframe(0, createDefaultTransform())];
  layer.element.fontFamily = family;
  layer.element.fontWeight = weight;
  layer.element.content = 'Confidential headline';
  return layer;
}

function mockSource(options: { metadata?: string; notice?: string; data?: ArrayBuffer } = {}) {
  const request = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.endsWith('/METADATA.pb')) return new Response(options.metadata ?? meta);
    if (url.endsWith('/OFL.txt')) return new Response(options.notice ?? license);
    if (url.endsWith('.ttf')) return new Response(options.data ?? new Uint8Array(bytes));
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

it('embeds a single variable font for multiple weights and children, with a license and local playback path', async () => {
  const fetch = mockSource();
  const a = createComposition({ layers: [text('"Inter", sans-serif', 400), text('Inter', 700)] });
  const b = createComposition({ layers: [text('inter', 900)] });
  expect(await resolveExportFonts([a, b])).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(3);
  for (const [url, options] of fetch.mock.calls) {
    expect(url).toMatch(
      /^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/[a-f0-9]{40}\/ofl\/inter\//,
    );
    expect(url).not.toContain('Confidential');
    expect(options).toMatchObject({
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  }
  expect(a.assets).toHaveLength(1);
  expect(b.assets).toEqual(a.assets);
  expect(a.assets[0]).toMatchObject({
    fontFamily: 'Inter',
    fontWeight: '100 900',
    fontStyle: 'normal',
    licenseText: license,
  });
  const project = createProject({ compositions: [a], mainCompositionId: a.id });
  const out = buildExportArtifactsWithRuntime(project, a, 'class GraphicElement {}');
  expect(out.errors).toEqual([]);
  const path = out.descriptor!.fonts![0]!.source;
  expect(path).toMatch(/^assets\/.+\.ttf$/);
  expect(out.resources.find((r) => r.path === path)?.data).toEqual(bytes.toString('base64'));
  expect(out.resources.some((r) => r.path.startsWith('licenses/') && r.data === license)).toBe(
    true,
  );
  expect(out.manifest.renderRequirements?.[0]?.accessToPublicInternet).toEqual({ exact: false });
  expect(buildOfflinePreviewHtml(out)).toContain(bytes.toString('base64').slice(0, 160));
});

it('chooses a matching static italic file for a styled run and reports an unavailable weight', async () => {
  const fetch = mockSource();
  const layer = text('system-ui');
  if (layer.element.type !== 'text') throw new Error();
  layer.element.runs = [
    { text: 'Confidential', fontFamily: 'Inter', fontStyle: 'italic', fontWeight: 700 },
    { text: ' headline', fontFamily: 'Inter', fontStyle: 'italic', fontWeight: 500 },
  ];
  const composition = createComposition({ layers: [layer] });
  expect(await resolveExportFonts([composition])).toEqual([
    expect.stringContaining('Inter (500 italic)'),
  ]);
  expect(fetch.mock.calls.at(-1)?.[0]).toMatch(/Inter-BoldItalic\.ttf$/);
  expect(composition.assets[0]).toMatchObject({ fontStyle: 'italic', fontWeight: '700' });
});

it('leaves author-provided faces alone and shares them only for coordinated output', async () => {
  const fetch = mockSource();
  const face: Asset = createAsset({
    id: 'custom',
    kind: 'font',
    fontFamily: 'Inter',
    fontWeight: '400',
    dataUri: 'data:font/ttf;base64,AAAA',
  });
  const a = createComposition({ layers: [text(), text('Inter', 700)], assets: [face] });
  const b = createComposition({ layers: [text()] });
  expect(await resolveExportFonts([a, b], { shareEmbedded: true })).toEqual([
    expect.stringContaining('Inter (700 normal)'),
  ]);
  expect(a.assets).toEqual([face]);
  expect(b.assets).toEqual([face]);
  expect(fetch).not.toHaveBeenCalled();
});

it('does not send unknown family names, fallback stacks or unsafe metadata filenames to a server', async () => {
  const fetch = mockSource({ metadata: meta.replace('Inter[opsz,wght].ttf', '../../private.ttf') });
  const c = createComposition({
    layers: [text('Company Confidential'), text('system-ui, Inter'), text()],
  });
  expect(await resolveExportFonts([c])).toHaveLength(2);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]![0]).toMatch(/ofl\/inter\/METADATA\.pb$/);
  expect(c.assets).toEqual([]);
});

it.each([{ notice: '<html>unavailable</html>' }, { data: new Uint8Array([1, 2, 3]).buffer }])(
  'never packages an invalid font or a missing license',
  async (options) => {
    mockSource(options);
    const c = createComposition({ layers: [text()] });
    expect(await resolveExportFonts([c])).toEqual([expect.stringContaining('Inter')]);
    expect(c.assets).toEqual([]);
  },
);

it('reports offline failures but propagates cancellation', async () => {
  const controller = new AbortController();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockImplementation(() => {
        controller.abort();
        throw controller.signal.reason;
      }),
  );
  const c = createComposition({ layers: [text()] });
  expect(await resolveExportFonts([c])).toEqual([expect.stringContaining('Inter')]);
  await expect(resolveExportFonts([c], { signal: controller.signal })).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(c.assets).toEqual([]);
});
