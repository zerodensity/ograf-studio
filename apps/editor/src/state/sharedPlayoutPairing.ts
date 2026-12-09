export interface SharedPlayoutPairingCode {
  code: string;
  expiresAt: number;
}

/** Only the local Studio UI can request a code; it is redeemed in the other browser. */
export async function createSharedPlayoutPairingCode(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<SharedPlayoutPairingCode> {
  const response = await fetcher('/api/shared-playout/pairing-code', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  const value: unknown = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (!response.ok) {
    const message =
      value && typeof value === 'object' && 'error' in value && typeof value.error === 'string'
        ? value.error
        : 'Could not create a pairing code. Try again.';
    throw new Error(message);
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('code' in value) ||
    typeof value.code !== 'string' ||
    !/^\d{8}$/.test(value.code) ||
    !('expiresAt' in value) ||
    !Number.isSafeInteger(value.expiresAt) ||
    (value.expiresAt as number) <= Date.now()
  )
    throw new Error('Studio returned an invalid or expired pairing code. Create a new code.');
  return { code: value.code, expiresAt: value.expiresAt as number };
}
