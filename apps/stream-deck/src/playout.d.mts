export const defaultStudioPort: number;

export interface TransitionKeySettings {
  graphicId: string;
  slotId: string;
  stateId?: string;
  publicationId?: string;
  manifestUrl?: string;
}

export interface TransitionTargets {
  publicationId: string;
  manifestUrl: string;
  graphicId: string;
  graphicName: string;
  lanes: Array<{
    id: string;
    label: string;
    thumbnailUrl?: string;
    templates: Array<{ id: string; label: string; thumbnailUrl?: string }>;
  }>;
}

export function loadTransitionTargets(port?: number): Promise<TransitionTargets>;

export function loadThumbnailImage(
  manifestUrl: string,
  thumbnailUrl: string,
  signal?: AbortSignal,
): Promise<string>;

export type TransitionTargetUpdate =
  | { status: 'loading' | 'offline' | 'unavailable'; targets?: never }
  | { status: 'ready'; targets: TransitionTargets };

export function watchTransitionTargets(
  port: number,
  onUpdate: (update: TransitionTargetUpdate) => void,
  signal: AbortSignal,
): Promise<void>;

export function runTransport(
  action: 'next' | 'previous' | 'out' | 'take-template' | 'take-lane-out',
  port?: number,
  settings?: TransitionKeySettings,
): Promise<void>;
