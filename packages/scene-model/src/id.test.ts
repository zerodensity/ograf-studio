import { afterEach, describe, expect, it, vi } from 'vitest';
import { createId, createScopedUuid, randomUuid, withStableGeneratedIds } from './id';

describe('random UUIDs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('prefers the native method with its Crypto receiver', () => {
    const native = vi.fn(() => '12345678-1234-4567-8912-123456789012');
    vi.stubGlobal('crypto', { randomUUID: native });
    expect(randomUuid()).toBe('12345678-1234-4567-8912-123456789012');
    expect(native.mock.contexts).toEqual([globalThis.crypto]);
  });

  it('uses fresh secure bytes with version 4 and variant bits when randomUUID is unavailable', () => {
    let value = 0;
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(value++));
    vi.stubGlobal('crypto', { getRandomValues });
    expect(randomUuid()).toBe('00000000-0000-4000-8000-000000000000');
    expect(createId('layer')).toBe('layer-01010101-0101-4101-8101-010101010101');
    value = 255;
    expect(createScopedUuid()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
    expect(getRandomValues).toHaveBeenCalledTimes(3);
  });

  it('keeps seeded IDs deterministic and refuses to generate random IDs without secure entropy', () => {
    vi.stubGlobal('crypto', undefined);
    const seed = 'recipe-12345678-1234-4567-8912-123456789012';
    expect(withStableGeneratedIds(seed, () => [createId('layer'), createScopedUuid()])).toEqual([
      `layer-${seed}-0`,
      '12345678-1234-4567-8912-000000000001',
    ]);
    expect(randomUuid).toThrow('secure source of random bytes');
  });
});

describe('stable recipe identity scope', () => {
  it('repeats a seeded sequence, keeps scopes distinct, and restores state after errors', () => {
    const seed = 'recipe-12345678-1234-4567-8912-123456789012';
    const generate = () =>
      withStableGeneratedIds(seed, () => [
        createId('layer'),
        createScopedUuid(),
        createId('field'),
      ]);
    expect(generate()).toEqual(generate());
    expect(generate()[1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(withStableGeneratedIds(seed, () => createId('layer'))).not.toBe(
      withStableGeneratedIds('recipe-87654321-1234-4567-8912-123456789012', () =>
        createId('layer'),
      ),
    );
    expect(() =>
      withStableGeneratedIds(seed, () => {
        throw new Error('failure');
      }),
    ).toThrow('failure');
    expect(createId('layer')).not.toContain(seed);
  });
});
