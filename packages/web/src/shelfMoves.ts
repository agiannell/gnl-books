import { formatDate } from './format.ts';
import type { Read } from './bookPageEntry.ts';
import type { Shelf } from './queries.generated.ts';

export type ShelfName = Shelf;

export const SHELF_NAMES: Record<ShelfName, string> = {
  TO_READ: 'Want to read',
  CURRENTLY_READING: 'Reading now',
  READ: 'Read',
};

export const READING_ORDER: ShelfName[] = ['TO_READ', 'CURRENTLY_READING', 'READ'];

export function seenRead(shown: { shelf: ShelfName; reads: Read[] } | undefined): Read | null {
  const latest = shown?.shelf === 'READ' ? shown.reads[0] : undefined;
  if (!latest) return null;
  const { id, dateStarted, dateRead } = latest;
  return { id, dateStarted, dateRead };
}

function whatIsRemoved({ dateRead }: { dateRead: string | null }): string {
  const finished = dateRead && formatDate(dateRead);
  return `It won’t count as read any more${finished ? `, and its finish date, ${finished}, will be removed` : ''}.`;
}

/**
 * Why a book read more than once is not moved off Read, or null when the move can go ahead: the API
 * would remove the latest read, which may not be the mistaken one.
 */
export function keptOnReadNotice(from: ShelfName, to: ShelfName, readCount: number): string | null {
  if (from !== 'READ' || to === 'READ' || readCount < 2) return null;
  return `It has been read ${readCount} times, so it stays on ${SHELF_NAMES.READ}.`;
}

/**
 * What to ask before moving a book the reader already has from one shelf to another, or null when
 * there is nothing to ask. Moving forward is ordinary progress; moving back is more likely a child's
 * slip.
 */
export function moveQuestion(from: ShelfName, to: ShelfName, entry: { dateRead: string | null }): string | null {
  if (READING_ORDER.indexOf(to) >= READING_ORDER.indexOf(from)) return null;

  const question = `Move it from ${SHELF_NAMES[from]} to ${SHELF_NAMES[to]}?`;
  return from === 'READ' ? `${question} ${whatIsRemoved(entry)}` : question;
}
