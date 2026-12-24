/** One logical message at a time in each direction. A reconnect always starts empty. */
export const EDITOR_TRANSFER_CAPABILITY = 'editor-transfer-v1';
const PART = 256 * 1024; // UTF-16 units, at most 1.5 MiB after JSON escaping.
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_QUEUE = 128;
const IDLE_MS = 30_000;
const REF = '\0';
const utf8 = new TextEncoder();

function sizeError(): never {
  throw new Error('Editor transfer exceeds 128 MiB. Reduce embedded resources and retry.');
}

// The dictionary is scoped to one message. Never interpret reference-shaped object properties
// or look up resources supplied by a previous document. Preserve literal NUL-prefixed strings.
function encode(value: unknown) {
  const index = new Map<string, { ref: string; extraBytes: number }>();
  let expandedDelta = 0;
  let escaped = false;
  const body = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'string') return item;
    if (item.length >= 4096 && item.startsWith('data:')) {
      let entry = index.get(item);
      if (!entry) {
        const ref = REF + index.size;
        entry = {
          ref,
          extraBytes: utf8.encode(JSON.stringify(item)).length - JSON.stringify(ref).length,
        };
        index.set(item, entry);
      }
      expandedDelta += entry.extraBytes;
      return entry.ref;
    }
    if (item.startsWith(REF)) {
      escaped = true;
      expandedDelta -= 6; // one extra escaped NUL
      return REF + item;
    }
    return item;
  });
  if (!index.size && !escaped && body.length <= PART)
    return { raw: body, bytes: utf8.encode(body).length, framed: false };
  if (
    body.length + expandedDelta > MAX_BYTES ||
    utf8.encode(body).length + expandedDelta > MAX_BYTES
  )
    sizeError();
  const raw = JSON.stringify([...index.keys()]) + '\n' + body;
  if (raw.length > MAX_BYTES) sizeError();
  const bytes = utf8.encode(raw).byteLength;
  if (bytes > MAX_BYTES) sizeError();
  return { raw, bytes, framed: true };
}

/** Check the actual encoded and expanded sizes before publishing a large editor edit. */
export function assertEditorTransferFits(value: unknown): void {
  encode(value);
}

function unpack(raw: string) {
  const separator = raw.indexOf('\n');
  if (separator < 2) throw new Error('Invalid editor transfer dictionary.');
  const resources: unknown = JSON.parse(raw.slice(0, separator));
  if (
    !Array.isArray(resources) ||
    resources.some((v) => typeof v !== 'string' || v.length < 4096 || !v.startsWith('data:'))
  )
    throw new Error('Invalid editor transfer resource.');
  const sizes = resources.map((v) => utf8.encode(JSON.stringify(v)).length);
  const body = raw.slice(separator + 1);
  let expanded = utf8.encode(body).length;
  return JSON.parse(body, (_key, item: unknown) => {
    if (typeof item !== 'string' || !item.startsWith(REF)) return item;
    if (item.startsWith(REF + REF)) {
      expanded -= 6;
      return item.slice(1);
    }
    const id = Number(item.slice(1));
    if (!Number.isSafeInteger(id) || id < 0 || id >= resources.length || item !== REF + id)
      throw new Error('Invalid editor transfer reference.');
    expanded += sizes[id]! - JSON.stringify(item).length;
    if (expanded > MAX_BYTES) sizeError();
    return resources[id];
  }) as unknown;
}

type Outgoing = ReturnType<typeof encode> & { id: number; offset: number; snapshot: boolean };
type Incoming = { id: number; length: number; offset: number; bytes: number; parts: string[] };

export class EditorTransport {
  private nextId = 1;
  private queue: Outgoing[] = [];
  private bytes = 0;
  private incoming: Incoming | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private readonly write: (data: string) => void;
  private readonly fail: (message: string) => void;

  constructor(write: (data: string) => void, fail: (message: string) => void) {
    this.write = write;
    this.fail = fail;
  }

  get receiving() {
    return !!this.incoming;
  }

  dispose() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.incoming = undefined;
    this.queue = [];
    this.bytes = 0;
  }

  private deadline() {
    clearTimeout(this.timer);
    if (this.incoming || this.queue.length)
      this.timer = setTimeout(
        () => this.abort('Editor transfer stalled. Reconnect and retry.'),
        IDLE_MS,
      );
  }

  private abort(message: string) {
    this.dispose();
    this.fail(message);
  }

  send(value: unknown): boolean {
    if (this.stopped) return false;
    try {
      const item = encode(value);
      const snapshot =
        typeof value === 'object' &&
        value !== null &&
        'type' in value &&
        !('resolveRevision' in value) &&
        value.type === 'editor.project';
      // Coalesce only adjacent, unsent UI snapshots. Never cross a command or an in-flight frame.
      const tail = this.queue.at(-1);
      if (snapshot && tail?.snapshot && !tail.offset) {
        this.bytes -= tail.bytes;
        this.queue.pop();
      }
      if (this.bytes + item.bytes > MAX_BYTES || this.queue.length >= MAX_QUEUE)
        throw new Error('Editor transfer queue is full. Wait for synchronization and retry.');
      this.bytes += item.bytes;
      this.queue.push({ ...item, id: this.nextId++, offset: 0, snapshot });
      if (this.queue.length === 1) this.flush();
      return true;
    } catch (error) {
      this.abort(error instanceof Error ? error.message : 'Could not send the editor update.');
      return false;
    }
  }

  private flush() {
    for (let item = this.queue[0]; item; item = this.queue[0]) {
      if (item.framed) {
        const { raw, id, offset } = item;
        const data = raw.slice(offset, offset + PART);
        item.offset += data.length;
        this.write(JSON.stringify({ type: 'bridge.part', id, offset, length: raw.length, data }));
        break; // wait for the peer before handing another part to the socket
      }
      this.write(item.raw);
      this.bytes -= item.bytes;
      this.queue.shift();
    }
    this.deadline();
  }

  receive(raw: string): unknown {
    if (this.stopped) return;
    try {
      const part = JSON.parse(raw);
      if (part?.type === 'editor.replaced') {
        this.dispose();
        return part;
      }
      if (part?.type === 'bridge.ack') {
        const item = this.queue[0];
        if (!item?.framed || part.id !== item.id || part.offset !== item.offset)
          throw new Error('Unexpected editor transfer acknowledgement.');
        if (item.offset === item.raw.length) {
          this.bytes -= item.bytes;
          this.queue.shift();
        }
        this.flush();
        return;
      }
      if (part?.type !== 'bridge.part') {
        if (this.incoming) throw new Error('Interrupted editor transfer.');
        return part;
      }
      const { id, offset, length, data } = part;
      if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        !Number.isSafeInteger(length) ||
        length < 1 ||
        length > MAX_BYTES ||
        typeof data !== 'string' ||
        data.length !== Math.min(PART, length - offset)
      )
        throw new Error('Invalid editor transfer part.');
      const transfer: Incoming = this.incoming ?? { id, length, offset: 0, bytes: 0, parts: [] };
      if (transfer.id !== id || transfer.offset !== offset || transfer.length !== length)
        throw new Error('Out-of-order editor transfer.');
      transfer.bytes += utf8.encode(data).length;
      if (transfer.bytes > MAX_BYTES) sizeError();
      transfer.parts.push(data);
      transfer.offset += data.length;
      const complete = transfer.offset === length;
      const message = complete ? unpack(transfer.parts.join('')) : undefined;
      this.incoming = complete ? undefined : transfer;
      this.write(JSON.stringify({ type: 'bridge.ack', id, offset: transfer.offset }));
      this.deadline();
      return message;
    } catch (error) {
      this.abort(
        error instanceof SyntaxError
          ? 'Malformed editor transfer.'
          : error instanceof Error
            ? error.message
            : 'Editor transfer failed.',
      );
    }
  }
}
