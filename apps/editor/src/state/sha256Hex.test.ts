import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './sha256Hex';

describe('SHA-256 for editor bytes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses Web Crypto when available and produces identical hashes over LAN HTTP', async () => {
    const abc = new Uint8Array([0, 97, 98, 99, 255]).subarray(1, 4);
    const expected = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    const digest = vi.spyOn(crypto.subtle, 'digest');
    expect(await sha256Hex(abc)).toBe(expected);
    expect(digest).toHaveBeenCalledOnce();

    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(await sha256Hex(abc)).toBe(expected);
    expect(await sha256Hex(abc.slice().buffer)).toBe(expected);
    expect(await sha256Hex(new ArrayBuffer(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('propagates errors from an available native digest', async () => {
    vi.spyOn(crypto.subtle, 'digest').mockRejectedValueOnce(new Error('Digest failed'));
    await expect(sha256Hex(new Uint8Array([1]))).rejects.toThrow('Digest failed');
  });
});
