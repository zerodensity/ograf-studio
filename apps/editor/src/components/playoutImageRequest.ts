import { readPlayoutImageFile } from '@ograf-editor/ui-kit/playout-image-file';

/** Cancel superseded reads even if the underlying decoder resolves after abort. */
export class PlayoutImageRequest {
  #pending: AbortController | null = null;

  cancel(): void {
    this.#pending?.abort();
    this.#pending = null;
  }

  async read(
    file: File,
    document: Document,
    options: { maxDataBytes?: number },
    isCurrent: () => boolean,
    reader = readPlayoutImageFile,
  ): Promise<{ value: string; name: string } | undefined> {
    this.cancel();
    const pending = new AbortController();
    this.#pending = pending;
    const current = () => this.#pending === pending && !pending.signal.aborted && isCurrent();
    try {
      const result = await reader(file, document, { ...options, signal: pending.signal });
      return current() ? result : undefined;
    } catch (cause) {
      if (current()) throw cause;
      return undefined;
    } finally {
      if (this.#pending === pending) this.#pending = null;
    }
  }
}

/** Reserve the rest of the form before embedding an image in a bounded JSON command. */
export function playoutImageValueBudget(
  values: Record<string, unknown>,
  fieldKey: string,
  maximum?: number,
): number | undefined {
  if (maximum === undefined) return undefined;
  try {
    const bytes = new TextEncoder().encode(
      JSON.stringify({ ...values, [fieldKey]: '' }),
    ).byteLength;
    return Math.max(0, maximum - bytes);
  } catch {
    return 0;
  }
}
