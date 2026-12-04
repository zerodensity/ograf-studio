export const defaultStudioPort: number;

export interface TransitionKeySettings {
  graphicId: string;
  slotId: string;
  stateId?: string;
}

export interface TransitionTargets {
  graphicId: string;
  graphicName: string;
  lanes: Array<{
    id: string;
    label: string;
    templates: Array<{ id: string; label: string }>;
  }>;
}

export function loadTransitionTargets(port?: number): Promise<TransitionTargets>;

export function runTransport(
  action: 'next' | 'previous' | 'out' | 'take-template' | 'take-lane-out',
  port?: number,
  settings?: TransitionKeySettings,
): Promise<void>;
