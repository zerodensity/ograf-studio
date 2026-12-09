import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSharedPlayoutPairingCode } from './sharedPlayoutPairing';

afterEach(() => vi.restoreAllMocks());

describe('Studio pairing code requests', () => {
  it('requests through the Studio origin without sending a code or publication', async () => {
    const result = { code: '00123456', expiresAt: Date.now() + 300_000 };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(result)));
    const signal = new AbortController().signal;
    await expect(createSharedPlayoutPairingCode(signal, fetcher)).resolves.toEqual(result);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/shared-playout/pairing-code', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  });

  it('surfaces an actionable server failure instead of displaying a code', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: 'Shared playout is disabled.' }), { status: 503 }),
      );
    await expect(
      createSharedPlayoutPairingCode(new AbortController().signal, fetcher),
    ).rejects.toThrow('Shared playout is disabled.');
  });

  it.each([
    { code: '1234567', expiresAt: Number.MAX_SAFE_INTEGER },
    { code: '123456789', expiresAt: Number.MAX_SAFE_INTEGER },
    { code: 12345678, expiresAt: Number.MAX_SAFE_INTEGER },
    { code: '12345678', expiresAt: '300000' },
    { code: '12345678', expiresAt: 1 },
    { code: '12345678', expiresAt: null },
  ])('rejects an unusable pairing response %#', async (result) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(result)));
    await expect(
      createSharedPlayoutPairingCode(new AbortController().signal, fetcher),
    ).rejects.toThrow('Studio returned an invalid or expired pairing code.');
  });

  it('does not turn a cancelled request into an invalid-code error', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => {
      controller.abort(new Error('Pairing panel closed.'));
      return new Response('{}');
    });
    await expect(createSharedPlayoutPairingCode(controller.signal, fetcher)).rejects.toThrow(
      'Pairing panel closed.',
    );
  });
});
