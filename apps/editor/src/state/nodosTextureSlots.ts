import type { NodosTextureSlotLabels } from '@ograf-editor/scene-model';
import { runDiscreteHistoryStep } from './historyStore';
import { applyProjectSetChange } from './projectSetSession';
import { useProjectSetStore } from './projectSetStore';
import { useProjectStore } from './projectStore';

export { DEFAULT_NODOS_TEXTURE_SLOT, NODOS_TEXTURE_SLOTS } from '@ograf-editor/scene-model';

const emptyLabels: Readonly<NodosTextureSlotLabels> = Object.freeze({});

export function setNodosTextureSlotLabel(slot: string, label: string): void {
  if (!slot.trim()) return;
  const { projectSet } = useProjectSetStore.getState();
  const { project } = useProjectStore.getState();
  const labels =
    (projectSet ? projectSet.nodosTextureSlotLabels : project.nodosTextureSlotLabels) ??
    emptyLabels;
  const next = label.trim();
  const previous = Object.hasOwn(labels, slot) ? labels[slot] : '';
  if (previous === next) return;

  const updated = { ...labels, ...(next ? { [slot]: next } : {}) };
  if (!next) delete updated[slot];
  const withLabels = <T extends { nodosTextureSlotLabels?: NodosTextureSlotLabels }>(
    document: T,
  ): T => {
    const updatedDocument = { ...document };
    if (Object.keys(updated).length) updatedDocument.nodosTextureSlotLabels = updated;
    else delete updatedDocument.nodosTextureSlotLabels;
    return updatedDocument;
  };
  const historyLabel = 'Rename texture input label';
  if (projectSet) {
    applyProjectSetChange(withLabels(projectSet), false, historyLabel);
  } else {
    runDiscreteHistoryStep(() => {
      useProjectStore.setState({ project: withLabels(project) });
    }, historyLabel);
  }
}

export function useNodosTextureSlotLabels(): {
  labels: Readonly<NodosTextureSlotLabels>;
  setLabel: (slot: string, label: string) => void;
} {
  const setLabels = useProjectSetStore((state) =>
    state.projectSet ? (state.projectSet.nodosTextureSlotLabels ?? emptyLabels) : undefined,
  );
  const projectLabels = useProjectStore((state) => state.project.nodosTextureSlotLabels);
  return { labels: setLabels ?? projectLabels ?? emptyLabels, setLabel: setNodosTextureSlotLabel };
}
