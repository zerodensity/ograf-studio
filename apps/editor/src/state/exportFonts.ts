export interface ExportFontOptions {
  signal?: AbortSignal;
  onFontWarnings?: (warnings: string[]) => Promise<void>;
}

/** Check cancellation both before and after an optional operator decision. */
export async function reviewExportFonts(
  warnings: string[],
  { signal, onFontWarnings }: ExportFontOptions,
): Promise<void> {
  signal?.throwIfAborted();
  if (warnings.length) await onFontWarnings?.(warnings);
  signal?.throwIfAborted();
}
