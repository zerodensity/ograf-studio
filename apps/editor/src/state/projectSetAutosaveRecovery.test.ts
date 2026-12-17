import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '@ograf-editor/scene-model';
import { addProjectSetTemplate, createProjectSet } from './projectSet';

const FALLBACK = 'ograf-editor:autosave-project-set';
const RECORD = 'project-set';

function fixture(name: string) {
  const projectSet = addProjectSetTemplate(
    addProjectSetTemplate(
      createProjectSet(name, createProject({ name: `${name} first` })),
      createProject({ name: `${name} middle` }),
    ),
    createProject({ name: `${name} last` }),
  );
  const activeTemplateId = projectSet.templates[1]!.id;
  projectSet.activeTemplateId = activeTemplateId;
  return { projectSet, activeTemplateId };
}

/** Hold atomic commits while retaining the prior durable snapshot, as after an interrupted writer. */
function indexedStorage() {
  const records = new Map<string, unknown>();
  const pending: Array<{ complete(): void; fail(): void }> = [];
  const state = { delayed: false, failing: false };
  const database = {
    objectStoreNames: { contains: () => true },
    transaction: (_name: string, mode: string) => {
      let queued = 0;
      let reads = 0;
      let finished = false;
      const changes: Array<() => void> = [];
      const transaction = {
        error: null as Error | null,
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: () => ({
          put(value: unknown, key: string) {
            const copy = structuredClone(value);
            changes.push(() => records.set(key, copy));
            schedule();
          },
          delete(key: string) {
            changes.push(() => records.delete(key));
            schedule();
          },
          get(key: string) {
            const request = {
              result: undefined as unknown,
              onsuccess: null as (() => void) | null,
            };
            reads++;
            queueMicrotask(() => {
              request.result = structuredClone(records.get(key));
              request.onsuccess?.();
              reads--;
              schedule();
            });
            return request;
          },
        }),
      };
      function schedule() {
        const current = ++queued;
        queueMicrotask(() => {
          if (finished || reads || current !== queued) return;
          const complete = () => {
            if (finished) return;
            finished = true;
            changes.forEach((change) => change());
            transaction.oncomplete?.();
          };
          const fail = () => {
            if (finished) return;
            finished = true;
            transaction.error = new Error('IndexedDB transaction failed.');
            transaction.onabort?.();
          };
          if (mode === 'readwrite' && state.delayed) pending.push({ complete, fail });
          else if (mode === 'readwrite' && state.failing) fail();
          else complete();
        });
      }
      return transaction;
    },
  };
  const factory = {
    open: () => {
      const request = { result: database, onsuccess: null as (() => void) | null };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    },
  };
  return { factory, records, state, pending };
}

let values: Map<string, string>;
let idb: ReturnType<typeof indexedStorage>;
let failFallbackWrites: boolean;

beforeEach(() => {
  vi.resetModules();
  values = new Map();
  idb = indexedStorage();
  failFallbackWrites = false;
  vi.stubGlobal('indexedDB', idb.factory);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failFallbackWrites && key === FALLBACK && value.startsWith('{'))
        throw new Error('Local storage quota exceeded.');
      values.set(key, value);
    },
    removeItem: (key: string) => values.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('complete template-set autosave recovery', () => {
  it('keeps the last complete IndexedDB set recoverable until its replacement commits', async () => {
    const io = await import('./fileIO');
    const previous = fixture('Previous');
    const next = fixture('Replacement');
    expect(await io.saveProjectSetAutosave(previous)).toBe(true);
    idb.state.delayed = true;
    const saving = io.saveProjectSetAutosave(next);
    await vi.waitFor(() => expect(idb.pending).toHaveLength(1));
    expect(await io.loadProjectSetAutosave()).toMatchObject(previous);
    expect(idb.records.get(RECORD)).toMatchObject(previous);
    idb.pending.shift()!.complete();
    expect(await saving).toBe(true);
    expect(await io.loadProjectSetAutosave()).toMatchObject(next);
  });

  it('retains a previous local fallback during a pending write and after both new destinations fail', async () => {
    const previous = fixture('Fallback');
    const raw = JSON.stringify({ version: 1, ...previous });
    values.set(FALLBACK, raw);
    const io = await import('./fileIO');
    idb.state.delayed = true;
    failFallbackWrites = true;
    const saving = io.saveProjectSetAutosave(fixture('Uncommitted'));
    await vi.waitFor(() => expect(idb.pending).toHaveLength(1));
    expect(values.get(FALLBACK)).toBe(raw);
    expect(await io.loadProjectSetAutosave()).toMatchObject(previous);
    idb.pending.shift()!.fail();
    expect(await saving).toBe(false);
    expect(await io.loadProjectSetAutosave()).toMatchObject(previous);
  });

  it('keeps the previous IndexedDB set when the write and local fallback both fail', async () => {
    const io = await import('./fileIO');
    const previous = fixture('Durable');
    expect(await io.saveProjectSetAutosave(previous)).toBe(true);
    idb.state.failing = true;
    failFallbackWrites = true;
    expect(await io.saveProjectSetAutosave(fixture('Rejected'))).toBe(false);
    expect(await io.loadProjectSetAutosave()).toMatchObject(previous);
  });

  it('honors an intentional clear immediately even if IndexedDB deletion fails', async () => {
    const io = await import('./fileIO');
    expect(await io.saveProjectSetAutosave(fixture('Closed'))).toBe(true);
    idb.state.delayed = true;
    const clearing = io.clearProjectSetAutosave();
    await vi.waitFor(() => expect(idb.pending).toHaveLength(1));
    expect(await io.loadProjectSetAutosave()).toBeNull();
    idb.pending.shift()!.fail();
    await clearing;
    expect(idb.records.has(RECORD)).toBe(true);
    expect(await io.loadProjectSetAutosave()).toBeNull();
  });

  it('does not remove a later clear marker created by another module context', async () => {
    const writer = await import('./fileIO');
    idb.state.delayed = true;
    const saving = writer.saveProjectSetAutosave(fixture('Older writer'));
    await vi.waitFor(() => expect(idb.pending).toHaveLength(1));
    vi.resetModules();
    const otherTab = await import('./fileIO');
    const clearing = otherTab.clearProjectSetAutosave();
    await vi.waitFor(() => expect(idb.pending).toHaveLength(2));
    const marker = values.get(FALLBACK);
    expect(marker).toBeTruthy();
    idb.pending.shift()!.complete();
    await saving;
    expect(values.get(FALLBACK)).toBe(marker);
    expect(await otherTab.loadProjectSetAutosave()).toBeNull();
    idb.pending.shift()!.fail();
    await clearing;
    expect(await otherTab.loadProjectSetAutosave()).toBeNull();
  });

  it('does not remove a newer complete fallback written in another module context', async () => {
    const writer = await import('./fileIO');
    idb.state.delayed = true;
    const saving = writer.saveProjectSetAutosave(fixture('Older writer'));
    await vi.waitFor(() => expect(idb.pending).toHaveLength(1));
    vi.resetModules();
    vi.stubGlobal('indexedDB', undefined);
    const otherTab = await import('./fileIO');
    const newer = fixture('Newer fallback');
    expect(await otherTab.saveProjectSetAutosave(newer)).toBe(true);
    const raw = values.get(FALLBACK);
    idb.pending.shift()!.complete();
    await saving;
    expect(values.get(FALLBACK)).toBe(raw);
    expect(await writer.loadProjectSetAutosave()).toMatchObject(newer);
  });

  it('stores all members and the active selection locally when IndexedDB is unavailable', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const io = await import('./fileIO');
    const expected = fixture('Local only');
    expect(await io.saveProjectSetAutosave(expected)).toBe(true);
    expect(await io.loadProjectSetAutosave()).toMatchObject(expected);
  });

  it('stores and restores the complete set when localStorage is unavailable', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage denied.');
      },
      setItem: () => {
        throw new Error('Storage denied.');
      },
      removeItem: () => {
        throw new Error('Storage denied.');
      },
    });
    const io = await import('./fileIO');
    const expected = fixture('Indexed only');
    expect(await io.saveProjectSetAutosave(expected)).toBe(true);
    expect(await io.loadProjectSetAutosave()).toMatchObject(expected);
  });

  it.each([undefined, 1])('reads a complete legacy fallback with version %s', async (version) => {
    const expected = fixture('Legacy');
    values.set(
      FALLBACK,
      JSON.stringify({ ...expected, ...(version === undefined ? {} : { version }) }),
    );
    const io = await import('./fileIO');
    expect(await io.loadProjectSetAutosave()).toMatchObject({ version: 1, ...expected });
  });

  it('keeps the legacy intentional-clear marker authoritative over an older indexed set', async () => {
    const io = await import('./fileIO');
    expect(await io.saveProjectSetAutosave(fixture('Previously closed'))).toBe(true);
    values.set(FALLBACK, '__cleared__');
    expect(await io.loadProjectSetAutosave()).toBeNull();
    expect(idb.records.has(RECORD)).toBe(true);
  });

  it('ignores a malformed fallback without deleting the last complete indexed set', async () => {
    const io = await import('./fileIO');
    const expected = fixture('Recoverable');
    expect(await io.saveProjectSetAutosave(expected)).toBe(true);
    values.set(FALLBACK, '{truncated');
    expect(await io.loadProjectSetAutosave()).toMatchObject(expected);
    expect(values.get(FALLBACK)).toBe('{truncated');
  });
});
