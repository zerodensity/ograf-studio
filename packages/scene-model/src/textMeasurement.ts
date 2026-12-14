export interface TextSampleBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Bounds are in composition pixels at the requested frame. Empty ink has no bounds. */
export interface TextPaintMeasurement {
  measurementStatus: 'measured' | 'unmeasured';
  measurementError?: string;
  layoutBounds?: TextSampleBounds | null;
  inkBounds?: TextSampleBounds | null;
  visibleBounds?: TextSampleBounds | null;
  clippedEdges?: ('left' | 'right' | 'top' | 'bottom')[];
  clippingOwners?: ('own-box' | 'parent' | 'mask' | 'crop' | 'reveal')[];
  clippingLayerId?: string;
  layoutOverflow?: boolean;
  inkClipped?: boolean;
  /** A reveal or moving mask sampled between lifecycle holds. */
  transitionClipping?: boolean;
}
