import { describe, expect, it, vi } from 'vitest';
import { PlayoutImageRequest, playoutImageValueBudget } from './playoutImageRequest';

const pending = () => {
  let resolve!: (image: { value: string; name: string }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ value: string; name: string }>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const file = { name: 'photo.png' } as File;
const document = {} as Document;

describe('operator image selection requests', () => {
  it('returns only a successfully decoded result in its original current context', async () => {
    const request = new PlayoutImageRequest();
    const image = { name: file.name, value: 'data:image/png;base64,YQ==' };
    const reader = vi.fn(async () => image);
    await expect(
      request.read(file, document, { maxDataBytes: 123 }, () => true, reader),
    ).resolves.toBe(image);
    expect(reader).toHaveBeenCalledWith(file, document, {
      maxDataBytes: 123,
      signal: expect.any(AbortSignal),
    });
  });

  it('aborts the older choice and ignores a late result even if its decoder ignores abort', async () => {
    const request = new PlayoutImageRequest();
    const first = pending();
    const second = pending();
    const signals: AbortSignal[] = [];
    const reader = vi.fn((_file: File, _document: Document, options?: { signal?: AbortSignal }) => {
      signals.push(options!.signal!);
      return signals.length === 1 ? first.promise : second.promise;
    });
    const old = request.read(file, document, {}, () => true, reader);
    const latest = request.read(file, document, {}, () => true, reader);
    expect(signals[0]!.aborted).toBe(true);
    first.resolve({ value: 'old', name: 'old.png' });
    second.resolve({ value: 'new', name: 'new.png' });
    await expect(old).resolves.toBeUndefined();
    await expect(latest).resolves.toEqual({ value: 'new', name: 'new.png' });
  });

  it('drops completion after a field/session switch, a disabled form or a manual source edit', async () => {
    for (const changed of ['session', 'disabled', 'manual edit']) {
      const request = new PlayoutImageRequest();
      const decoder = pending();
      let current = true;
      const reading = request.read(
        file,
        document,
        {},
        () => current,
        () => decoder.promise,
      );
      current = false;
      decoder.resolve({ value: changed, name: 'photo.png' });
      await expect(reading).resolves.toBeUndefined();
    }
  });

  it('does not expose errors from cancelled selections, but reports current failures', async () => {
    const request = new PlayoutImageRequest();
    const old = pending();
    const reading = request.read(
      file,
      document,
      {},
      () => true,
      () => old.promise,
    );
    request.cancel();
    old.reject(new Error('Old decode failed'));
    await expect(reading).resolves.toBeUndefined();
    await expect(
      request.read(
        file,
        document,
        {},
        () => true,
        async () => {
          throw new Error('Current decode failed');
        },
      ),
    ).rejects.toThrow('Current decode failed');
  });
});

describe('bounded operator image values', () => {
  it('reserves all sibling JSON and ignores the size of the image being replaced', () => {
    const values = { image: 'old'.repeat(100), title: 'Türkiye 🇹🇷', nested: { score: 4 } };
    const overhead = new TextEncoder().encode(JSON.stringify({ ...values, image: '' })).byteLength;
    expect(playoutImageValueBudget(values, 'image', 1024)).toBe(1024 - overhead);
    expect(playoutImageValueBudget(values, 'image')).toBeUndefined();
    expect(playoutImageValueBudget(values, 'image', 1)).toBe(0);
  });
});
