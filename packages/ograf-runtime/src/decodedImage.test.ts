import { describe, expect, it } from 'vitest';
import { prepareDecodedImage, waitForDecodedImage } from './decodedImage';

const deferred = () => {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

class ImageFixture extends EventTarget {
  src = '';
  crossOrigin: string | null = null;
  decoding = '';
  complete = false;
  naturalWidth = 0;
  naturalHeight = 0;
  decoded = deferred();
  decode() {
    return this.decoded.promise;
  }
  loaded(width = 640, height = 360) {
    this.complete = true;
    this.naturalWidth = width;
    this.naturalHeight = height;
    this.dispatchEvent(new Event('load'));
  }
}

describe('decoded image preparation', () => {
  it('waits for both loading and decoding in the supplied owner document', async () => {
    const image = new ImageFixture();
    const owner = {
      createElement(tag: string) {
        expect(tag).toBe('img');
        return image;
      },
    } as unknown as Document;
    const staged = prepareDecodedImage(
      owner,
      'data:image/png;base64,AA==',
      new AbortController().signal,
    );
    let ready = false;
    void staged.ready.then(() => (ready = true));
    expect(staged.image).toBe(image);
    image.loaded();
    await Promise.resolve();
    expect(ready).toBe(false);
    image.decoded.resolve();
    await staged.ready;
    expect(ready).toBe(true);
    expect(image.src).toBe(staged.src);
  });

  it('rejects missing or degenerate images before they can be adopted', async () => {
    const abort = new AbortController();
    const failed = new ImageFixture();
    const load = waitForDecodedImage(failed as unknown as HTMLImageElement, abort.signal);
    failed.dispatchEvent(new Event('error'));
    await expect(load).rejects.toThrow('image failed to load');
    const empty = new ImageFixture();
    empty.loaded(640, 0);
    await expect(
      waitForDecodedImage(empty as unknown as HTMLImageElement, abort.signal),
    ).rejects.toThrow('image failed to decode');
  });

  it('propagates decode failures', async () => {
    const image = new ImageFixture();
    const load = waitForDecodedImage(
      image as unknown as HTMLImageElement,
      new AbortController().signal,
    );
    image.loaded();
    image.decoded.reject(new Error('Invalid image bytes'));
    await expect(load).rejects.toThrow('Invalid image bytes');
  });

  it.each(['load', 'decode'])('cancels promptly during %s', async (phase) => {
    const image = new ImageFixture();
    const abort = new AbortController();
    const load = waitForDecodedImage(image as unknown as HTMLImageElement, abort.signal);
    if (phase === 'decode') {
      image.loaded();
      await Promise.resolve();
    }
    abort.abort();
    await expect(load).rejects.toThrow('cancelled');
  });

  it('sets anonymous mode before assigning a remote source', async () => {
    const image = new ImageFixture();
    let assigned = '';
    Object.defineProperty(image, 'src', {
      set(value: string) {
        expect(image.crossOrigin).toBe('anonymous');
        assigned = value;
      },
      get: () => assigned,
    });
    const owner = { createElement: () => image } as unknown as Document;
    const staged = prepareDecodedImage(
      owner,
      'https://images.example/photo.png',
      new AbortController().signal,
      'anonymous',
    );
    image.loaded();
    image.decoded.resolve();
    await staged.ready;
    expect(assigned).toBe('https://images.example/photo.png');
  });
});
