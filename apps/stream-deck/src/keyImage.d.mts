export type BrowserKeyKind =
  'browse-choice' | 'browse-page' | 'browse-back' | 'take-template' | 'take-lane-out';

export function fitTitle(title: string): { lines: string[]; size: number };
export function keyImage(kind: BrowserKeyKind, title: string, image?: string): string;
