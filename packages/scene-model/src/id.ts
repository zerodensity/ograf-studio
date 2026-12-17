import { bytesToHex } from '@noble/hashes/utils.js';

let scopedIds: { seed: string; next: number } | null = null;

/** LAN HTTP can expose getRandomValues without the secure-context randomUUID method. */
export function randomUuid(): ReturnType<Crypto['randomUUID']> {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto?.getRandomValues !== 'function')
    throw new Error('Cannot generate a UUID without a secure source of random bytes.');
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40; // UUID version 4
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 9562 variant
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createId(prefix: string): string {
  if (scopedIds) return `${prefix}-${scopedIds.seed}-${scopedIds.next++}`;
  return `${prefix}-${randomUuid()}`;
}

/** Preserve the legacy UUID shape for entities that do not use prefixed IDs. */
export function createScopedUuid(): string {
  if (!scopedIds) return randomUuid();
  const uuid = scopedIds.seed.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  )?.[0];
  if (!uuid) throw new Error('Stable identity seed must contain a UUID.');
  return `${uuid.slice(0, 24)}${(scopedIds.next++).toString(16).padStart(12, '0')}`;
}

/** Use only around synchronous, internally seeded recipe materialization. */
export function withStableGeneratedIds<T>(seed: string | undefined, work: () => T): T {
  if (!seed) return work();
  const previous = scopedIds;
  scopedIds = { seed, next: 0 };
  try {
    return work();
  } finally {
    scopedIds = previous;
  }
}
