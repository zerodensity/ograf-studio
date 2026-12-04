import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { studioUserSettingsDirectory } from './studioWorkspacePreferences';

const OPERATOR_KEY = /^[A-Za-z0-9_-]{32}$/;

export function createSharedPlayoutOperatorKey(): string {
  return randomBytes(24).toString('base64url');
}

export function sharedPlayoutOperatorKeyPath(): string {
  return join(studioUserSettingsDirectory(), 'playout-operator-key');
}

/**
 * The secret in the operator and dock links, kept for the operating-system user so a link saved in
 * an OBS dock or a bookmark still works after Studio restarts. Deleting the file retires every link
 * made from it.
 */
export async function loadSharedPlayoutOperatorKey(
  path = sharedPlayoutOperatorKeyPath(),
): Promise<string> {
  const stored = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  if (OPERATOR_KEY.test(stored.trim())) return stored.trim();
  const key = createSharedPlayoutOperatorKey();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, key, { mode: 0o600 });
  return key;
}
