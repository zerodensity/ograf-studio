import { Buffer } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadThumbnailImage, loadTransitionTargets } from './playout.mjs';

const studioOrigin = 'http://127.0.0.1:4551';
const packagePath = '/api/shared-playout/packages/current/';
const manifestUrl = studioOrigin + packagePath + 'graphic.ograf.json';
const storedThumbnail = 'assets/dock-thumbnails/template-1.png';
const thumbnailUrl = studioOrigin + packagePath + storedThumbnail;
const anotherThumbnail = 'assets/dock-thumbnails/template-2.png';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jL3cAAAAASUVORK5CYII=',
  'base64',
);

afterEach(() => vi.unstubAllGlobals());

describe('Stream Deck published thumbnails', () => {
  it('resolves exact slot/state thumbnails and uses a lane picture for shared presets', async () => {
    const missingState = 'missing';
    const states = {
      header: ['header-first', 'header-second'],
      mixed: ['mixed-first', 'mixed-second'],
      unmatched: [missingState, 'cross-lane', 'external', 'cross-package'],
    };
    const manifest = {
      id: 'example',
      name: 'Example',
      customActions: [{ id: 'transition.take' }],
      schema: {
        properties: {
          slots: {
            properties: Object.fromEntries(
              Object.entries(states).map(([id, keys]) => [
                id,
                {
                  type: 'object',
                  properties: { stateId: { enum: ['', ...keys] } },
                },
              ]),
            ),
          },
        },
      },
      v_ografDiscovery: {
        version: 1,
        kind: 'package',
        catalog: {
          states: [
            { slotId: 'header', id: 'header-first', templateId: 'header-template' },
            { slotId: 'header', id: 'header-second', templateId: 'header-template' },
            { slotId: 'mixed', id: 'mixed-first', templateId: 'header-template' },
            { slotId: 'mixed', id: 'mixed-second', templateId: 'mixed-template' },
            { slotId: 'header', id: 'cross-lane', templateId: 'header-template' },
            { slotId: 'unmatched', id: 'external', templateId: 'external-template' },
            { slotId: 'unmatched', id: 'cross-package', templateId: 'cross-package-template' },
          ],
        },
      },
      v_ografDockThumbnails: {
        'header-template': storedThumbnail,
        'mixed-template': anotherThumbnail,
        'external-template': `http://graphics.example/${storedThumbnail}`,
        'cross-package-template': `../old/${storedThumbnail}`,
      },
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          publicationId: 'live',
          manifestUrl: packagePath + 'graphic.ograf.json',
          revision: 1,
        }),
      )
      .mockResolvedValueOnce(Response.json(manifest));
    vi.stubGlobal('fetch', fetch);

    const targets = await loadTransitionTargets(4551);
    expect(targets.manifestUrl).toBe(manifestUrl);
    expect(targets.lanes).toEqual([
      {
        id: 'header',
        label: 'header',
        thumbnailUrl,
        templates: states.header.map((id) => ({ id, label: id, thumbnailUrl })),
      },
      {
        id: 'mixed',
        label: 'mixed',
        templates: [
          { id: 'mixed-first', label: 'mixed-first', thumbnailUrl },
          {
            id: 'mixed-second',
            label: 'mixed-second',
            thumbnailUrl: studioOrigin + packagePath + anotherThumbnail,
          },
        ],
      },
      {
        id: 'unmatched',
        label: 'unmatched',
        templates: states.unmatched.map((id) => ({ id, label: id })),
      },
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('reads a PNG and returns its data URI with redirects disabled', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(png), {
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(png.length) },
      }),
    );
    vi.stubGlobal('fetch', fetch);

    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).resolves.toBe(
      `data:image/png;base64,${png.toString('base64')}`,
    );
    expect(fetch).toHaveBeenCalledWith(
      new URL(thumbnailUrl),
      expect.objectContaining({
        redirect: 'error',
      }),
    );
  });

  it.each([
    `https://graphics.example${packagePath}${storedThumbnail}`,
    `${studioOrigin}/api/shared-playout/packages/sibling/${storedThumbnail}`,
    `${studioOrigin}${packagePath}assets%2Fdock-thumbnails/template-1.png`,
    `${thumbnailUrl}?search=1`,
  ])('avoids fetching a thumbnail outside the scoped package path: %s', async (url) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(loadThumbnailImage(manifestUrl, url)).rejects.toThrow('graphic package');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('checks content length and also caps a streamed body without a content length', async () => {
    const largerThanMax = 256 * 1024 + 1;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(png), {
          headers: { 'Content-Type': 'image/png', 'Content-Length': String(largerThanMax) },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(largerThanMax), {
          headers: { 'Content-Type': 'image/png' },
        }),
      );
    vi.stubGlobal('fetch', fetch);

    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).rejects.toThrow('256 KiB');
    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).rejects.toThrow('256 KiB');
  });

  it('rejects incorrect MIME, invalid PNG bytes and unbounded dimensions', async () => {
    const badDimensions = Buffer.from(png);
    badDimensions.writeUInt32BE(321, 16);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/jpeg' } }),
      )
      .mockResolvedValueOnce(
        new Response('not actually PNG', { headers: { 'Content-Type': 'image/png' } }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(badDimensions), { headers: { 'Content-Type': 'image/png' } }),
      );
    vi.stubGlobal('fetch', fetch);

    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).rejects.toThrow('must be a PNG');
    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).rejects.toThrow('not a PNG');
    await expect(loadThumbnailImage(manifestUrl, thumbnailUrl)).rejects.toThrow('PNG dimensions');
  });

  it('does not start a request after the image is no longer needed', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(
      loadThumbnailImage(manifestUrl, thumbnailUrl, controller.signal),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
