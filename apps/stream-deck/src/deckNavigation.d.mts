import type { TransitionKeySettings, TransitionTargets } from './playout.mjs';

export function createDeckNavigation(): {
  setTargets(targets: TransitionTargets | null): void;
  getView(choiceCount: number): {
    choices: Array<{ title: string; thumbnailUrl?: string } | null>;
    pageTitle: string;
    backTitle: string;
    takeTitle: string;
    takeThumbnailUrl?: string;
    outTitle: string;
    outThumbnailUrl?: string;
  };
  choose(index: number, choiceCount: number): void;
  nextPage(choiceCount: number): void;
  back(): void;
  targetFor(
    action: string,
  ): (TransitionKeySettings & { publicationId: string; manifestUrl: string }) | null;
};
