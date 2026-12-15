export const NODOS_TEXTURE_SLOTS: readonly string[] = Object.freeze(
  Array.from({ length: 16 }, (_, index) => `TextureInput${index + 1}`),
);

export const DEFAULT_NODOS_TEXTURE_SLOT = NODOS_TEXTURE_SLOTS[0]!;

export function isNodosTextureSlot(tag: string): boolean {
  return NODOS_TEXTURE_SLOTS.includes(tag);
}

/** Studio labels keyed by the exact Nodos texture slot name. */
export type NodosTextureSlotLabels = Record<string, string>;

export function validateNodosTextureSlotLabels(
  labels: unknown,
): asserts labels is NodosTextureSlotLabels {
  if (
    labels === null ||
    typeof labels !== 'object' ||
    Array.isArray(labels) ||
    Object.entries(labels).some(
      ([slot, label]) => !slot.trim() || typeof label !== 'string' || !label.trim(),
    )
  ) {
    throw new Error('Nodos texture slot labels must map slot names to non-empty text.');
  }
}
