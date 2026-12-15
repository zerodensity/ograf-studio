import { create } from 'zustand';
import type { Layer, LayerGroup } from '@ograf-editor/scene-model';

interface LayerClipboardState {
  layers: Layer[];
  groups: LayerGroup[];
  copy: (layers: Layer[], groups?: LayerGroup[]) => void;
}

export const useLayerClipboardStore = create<LayerClipboardState>((set) => ({
  layers: [],
  groups: [],
  copy: (layers, groups = []) =>
    set({ layers: structuredClone(layers), groups: structuredClone(groups) }),
}));
