import { useState } from 'react';
import type { SortOrder } from './shelfView.ts';

export interface ShelfChoices {
  search: string;
  order: SortOrder;
  /** By year, only for those the reader opened or closed. */
  openYears: Record<string, boolean>;
}

export const UNTOUCHED: ShelfChoices = { search: '', order: 'date', openYears: {} };

// In memory only: it outlives the page, so going back from a book finds it, and a reload clears it.
const choicesByReader = new Map<string, ShelfChoices>();

export const forgetShelfChoices = () => choicesByReader.clear();

/** The component using this must be keyed by the reader. */
export function useShelfChoices(profileId: string) {
  const [choices, setChoices] = useState(() => choicesByReader.get(profileId) ?? UNTOUCHED);

  function choose(change: Partial<ShelfChoices>) {
    const next = { ...choices, ...change };
    choicesByReader.set(profileId, next);
    setChoices(next);
  }

  return [choices, choose] as const;
}
