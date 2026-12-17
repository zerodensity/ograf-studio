import { afterAll, expect, it, vi } from 'vitest';
import { useProjectStore } from './projectStore';
import { useLivePlayoutStore } from './livePlayoutStore';
import { currentTemplateSetRevision } from './templateSetBridge';
import { handlePreviewPlayoutRequest } from './previewPlayoutBridge';

// These modules allocate IDs on import, before any UI can handle a startup error.
vi.hoisted(() => {
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
});
afterAll(() => vi.unstubAllGlobals());

it('initializes the editor and playout sessions with only LAN HTTP crypto APIs', async () => {
  const preview = await handlePreviewPlayoutRequest({ action: 'read', target: 'preview' });
  expect(useProjectStore.getState().project.id).toBeTruthy();
  const live = useLivePlayoutStore.getState().revision;
  const set = currentTemplateSetRevision();
  expect(live).toMatch(/^[a-f0-9-]{36}:\d+$/);
  expect(set).toMatch(/^[a-f0-9-]{36}:\d+$/);
  expect(live).not.toBe(set);
  expect(preview.revision).toMatch(/^preview:[a-f0-9-]{36}:\d+$/);
});
