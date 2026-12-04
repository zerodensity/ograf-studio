export const PLAYOUT_IMAGE_FILE_ACCEPT: string;

export function readPlayoutImageFile(
  file: File,
  document: Document,
  options?: {
    signal?: AbortSignal;
    maxDataBytes?: number;
    /** The caller owns the URL for the lifetime of its local preview session. */
    makeObjectUrl?: (file: Blob) => string;
  },
): Promise<{ value: string; name: string }>;
