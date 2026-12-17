import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSharedPlayoutOperatorKey } from './sharedPlayoutOperatorKey';

const folders: string[] = [];

async function settingsFolder() {
  const folder = await mkdtemp(join(tmpdir(), 'ograf-operator-key-'));
  folders.push(folder);
  return folder;
}

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true })));
});

describe('shared playout operator key', () => {
  it('creates the key once and returns the same one at the next start', async () => {
    const path = join(await settingsFolder(), 'OGrafStudio', 'playout-operator-key');
    const first = await loadSharedPlayoutOperatorKey(path);
    expect(first).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(await readFile(path, 'utf8')).toBe(first);
    expect(await loadSharedPlayoutOperatorKey(path)).toBe(first);
  });

  it('replaces a stored value that is not a key', async () => {
    const path = join(await settingsFolder(), 'playout-operator-key');
    await writeFile(path, '../preview');
    const key = await loadSharedPlayoutOperatorKey(path);
    expect(key).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(await readFile(path, 'utf8')).toBe(key);
  });

  it('reports a key file it cannot read', async () => {
    const path = join(await settingsFolder(), 'playout-operator-key');
    await mkdir(path);
    await expect(loadSharedPlayoutOperatorKey(path)).rejects.toThrow();
  });
});
