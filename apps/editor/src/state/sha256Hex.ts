import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

/** Hash only the requested byte range. LAN HTTP can lack SubtleCrypto. */
export async function sha256Hex(input: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = ArrayBuffer.isView(input) ? input : new Uint8Array(input);
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest !== 'function') return bytesToHex(sha256(bytes));

  // Web Crypto requires a non-shared buffer. Avoid copying ordinary archive and pixel data.
  const source =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  return bytesToHex(new Uint8Array(await subtle.digest('SHA-256', source)));
}
