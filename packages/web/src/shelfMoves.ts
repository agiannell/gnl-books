import type { ShelfName } from './queries.ts';

export const SHELF_NAMES: Record<ShelfName, string> = {
  TO_READ: 'Want to read',
  CURRENTLY_READING: 'Reading now',
  READ: 'Read',
};

const READING_ORDER: ShelfName[] = ['TO_READ', 'CURRENTLY_READING', 'READ'];

/**
 * What to ask before moving a book the reader already has from one shelf to another, or null to
 * move it without asking. `from` and `to` are never the same shelf. Moving forward is ordinary
 * progress; moving back is more likely a slip on a shared tablet.
 */
export function moveQuestion(from: ShelfName, to: ShelfName): string | null {
  if (READING_ORDER.indexOf(to) > READING_ORDER.indexOf(from)) return null;

  const question = `Move it from ${SHELF_NAMES[from]} to ${SHELF_NAMES[to]}?`;
  return from === 'READ' ? `${question} It will stop counting toward this year’s reading goal.` : question;
}
