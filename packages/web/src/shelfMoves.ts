import { formatDate } from './format.ts';
import type { ShelfName } from './queries.ts';

export const SHELF_NAMES: Record<ShelfName, string> = {
  TO_READ: 'Want to read',
  CURRENTLY_READING: 'Reading now',
  READ: 'Read',
};

export const READING_ORDER: ShelfName[] = ['TO_READ', 'CURRENTLY_READING', 'READ'];

function whatIsRemoved({ dateRead, readCount }: { dateRead: string | null; readCount: number }): string {
  const finished = dateRead && formatDate(dateRead);
  if (readCount > 1) {
    const which = finished ? `, finished ${finished},` : '';
    return `It has been read ${readCount} times. Only the latest${which} will be removed.`;
  }
  return `It won’t count as read any more${finished ? `, and its finish date, ${finished}, will be removed` : ''}.`;
}

/**
 * What to ask before moving a book the reader already has from one shelf to another, or null when
 * there is nothing to ask. Moving forward is ordinary progress; moving back is more likely a child's
 * slip.
 */
export function moveQuestion(
  from: ShelfName,
  to: ShelfName,
  entry: { dateRead: string | null; readCount: number },
): string | null {
  if (READING_ORDER.indexOf(to) >= READING_ORDER.indexOf(from)) return null;

  const question = `Move it from ${SHELF_NAMES[from]} to ${SHELF_NAMES[to]}?`;
  return from === 'READ' ? `${question} ${whatIsRemoved(entry)}` : question;
}
