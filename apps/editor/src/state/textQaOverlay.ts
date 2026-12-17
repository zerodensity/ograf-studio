import { create } from 'zustand';
import type { TextPaintMeasurement } from '@ograf-editor/scene-model';

export interface TextQaOverlay extends TextPaintMeasurement {
  compositionId: string;
  layerId: string;
  frame: number;
}

export const useTextQaOverlay = create<{ sample: TextQaOverlay | null }>(() => ({ sample: null }));
