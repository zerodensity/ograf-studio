import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createCertificationResourceUrls,
  decodePackagedDockThumbnails,
} from './certificationResources';

describe('certification package resources', () => {
  it('mounts exact ZIP binary/text bytes with MIME metadata and revokes every temporary URL', async () => {
    const blobs: Blob[] = [];
    const objectUrls = {
      createObjectURL: vi.fn((blob: Blob) => {
        blobs.push(blob);
        return `blob:fixture-${blobs.length}`;
      }),
      revokeObjectURL: vi.fn(),
    };
    const resources = createCertificationResourceUrls(
      [
        { path: 'assets/image.png', data: 'AAEC//4=', base64: true },
        {
          path: 'custom/no-extension',
          data: '<svg>ö</svg>',
          base64: false,
          mimeType: 'image/svg+xml',
        },
      ],
      objectUrls,
    );
    expect(new Uint8Array(await blobs[0]!.arrayBuffer())).toEqual(
      new Uint8Array([0, 1, 2, 255, 254]),
    );
    expect(await blobs[1]!.text()).toBe('<svg>ö</svg>');
    expect(blobs.map((blob) => blob.type)).toEqual(['image/png', 'image/svg+xml']);
    expect(resources.urls).toEqual({
      'assets/image.png': 'blob:fixture-1',
      'custom/no-extension': 'blob:fixture-2',
    });
    resources.dispose();
    resources.dispose();
    expect(objectUrls.revokeObjectURL.mock.calls).toEqual([['blob:fixture-1'], ['blob:fixture-2']]);
  });

  it('fails corrupt packaged bytes and releases resources already mounted before the failure', () => {
    const objectUrls = { createObjectURL: vi.fn(() => 'blob:created'), revokeObjectURL: vi.fn() };
    expect(() =>
      createCertificationResourceUrls(
        [
          { path: 'assets/first.txt', data: 'first', base64: false },
          { path: 'assets/broken.png', data: '%%invalid', base64: true },
        ],
        objectUrls,
      ),
    ).toThrow();
    expect(objectUrls.revokeObjectURL).toHaveBeenCalledWith('blob:created');
  });
});

describe('certification dock PNG decoding', () => {
  const resource = {
    path: 'assets/dock-thumbnails/template-1.png',
    base64: true,
    mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  };

  afterEach(() => vi.unstubAllGlobals());

  it('decodes exact package bytes once for a shared thumbnail and closes the bitmap', async () => {
    const close = vi.fn();
    const decode = vi.fn(async (png: Blob) => {
      expect(png.type).toBe('image/png');
      expect(Buffer.from(await png.arrayBuffer())).toEqual(Buffer.from(resource.data, 'base64'));
      return { close };
    });
    vi.stubGlobal('createImageBitmap', decode);
    const thumbnails = [
      { label: 'First child', resource },
      { label: 'Second child', resource },
    ];
    await expect(decodePackagedDockThumbnails(thumbnails)).resolves.toEqual([]);
    expect(decode).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it('rejects non-PNG bytes even when the decoder could display another format', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    await expect(
      decodePackagedDockThumbnails([
        { label: 'A child', resource: { ...resource, data: 'R0lGODlh' } },
      ]),
    ).resolves.toEqual([`A child is not a readable PNG at "${resource.path}".`]);
    expect(decode).not.toHaveBeenCalled();
  });

  it('closes a decoded bitmap after a cancelled export', async () => {
    const controller = new AbortController();
    const cancelled = new DOMException('Cancelled', 'AbortError');
    const close = vi.fn();
    let completeDecode!: (bitmap: { close: () => void }) => void;
    const decode = new Promise<{ close: () => void }>((resolve) => {
      completeDecode = resolve;
    });
    vi.stubGlobal('createImageBitmap', () => decode);
    const certification = decodePackagedDockThumbnails(
      [{ label: 'A child', resource }],
      controller.signal,
    );
    controller.abort(cancelled);
    await expect(certification).rejects.toBe(cancelled);
    completeDecode({ close });
    await decode;
    expect(close).toHaveBeenCalledOnce();
  });
});
