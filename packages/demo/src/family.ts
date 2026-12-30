import type { Shelf } from '@gnl-books/core';
import { CATALOG } from './catalog';

/** Fixed ids, so an address copied from one run of the demo still works in the next. */
export const fixedId = (table: number, n: number) => `00000000-0000-4000-8${table}00-${String(n).padStart(12, '0')}`;

export const FAMILY_ID = fixedId(1, 1);
export const FAMILY_NAME = 'The Marlowes';
export const JOIN_REQUEST = { id: fixedId(5, 1), sub: 'demo-neighbor', email: 'jordan@demo.example' };

export const READERS = {
  robin: { id: fixedId(2, 1), name: 'Robin', emoji: '🦉', color: '#c2571a', isParent: true },
  sam: { id: fixedId(2, 2), name: 'Sam', emoji: '🌿', color: '#2f7d5b', isParent: true },
  juniper: { id: fixedId(2, 3), name: 'Juniper', emoji: '🎧', color: '#4a63b8', isParent: false },
  pip: { id: fixedId(2, 4), name: 'Pip', emoji: '🐸', color: '#8a4bb0', isParent: false },
};

const MANUAL_BOOK = {
  id: fixedId(3, 999),
  sourceId: null,
  title: 'Grandpa’s Garden Notes',
  authors: ['Ansel Marlowe'],
  pages: 48,
};

const catalogBookId = (sourceId: string) => fixedId(3, Number(sourceId));

export const BOOKS = [...CATALOG.map((book) => ({ ...book, id: catalogBookId(book.sourceId) })), MANUAL_BOOK];

function daysBefore(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function earlierThisYear(today: string, days: number): string {
  const date = daysBefore(today, days);
  const newYear = `${today.slice(0, 4)}-01-01`;
  return date < newYear ? newYear : date;
}

interface EntryDetails {
  dateRead?: string;
  dateStarted?: string;
  /** The finish date of each read before `dateRead`'s, or null where it is not known. */
  earlierReads?: (string | null)[];
  currentPage?: number;
  currentPercent?: number;
  /** Oldest first, ending on `currentPage`. */
  savedPages?: { day: string; page: number }[];
  rating?: number;
  review?: string;
}

interface Entry extends EntryDetails {
  id: string;
  profileId: string;
  bookId: string;
  shelf: Shelf;
  dateAdded: string;
}

export interface Goal {
  profileId: string;
  year: number;
  target: number;
}

/** Noon UTC on the entry's latest date, or `now` if that has not come yet. */
export function lastUpdated(entry: Pick<Entry, 'dateRead' | 'dateAdded'>, now: Date): Date {
  const noon = new Date(`${entry.dateRead ?? entry.dateAdded}T12:00:00Z`);
  return noon < now ? noon : now;
}

export function demoShelves(today: string): Entry[] {
  const year = Number(today.slice(0, 4));
  const inYear = (yearsAgo: number, monthAndDay: string) => `${year - yearsAgo}-${monthAndDay}`;
  const manual = MANUAL_BOOK.id;
  const { robin, juniper, pip } = READERS;

  const shelved: [profileId: string, bookId: string, shelf: Shelf, details: EntryDetails][] = [
    [
      robin.id,
      catalogBookId('1008'),
      'read',
      { dateRead: earlierThisYear(today, 12), rating: 4, review: 'Quiet and clever. The last chapter earns it.' },
    ],
    [robin.id, catalogBookId('1009'), 'read', { dateRead: inYear(1, '03-18'), rating: 5 }],
    [
      robin.id,
      manual,
      'read',
      {
        dateRead: inYear(2, '07-04'),
        earlierReads: [inYear(6, '08'), `${year - 12}`],
        rating: 5,
        review: 'Every page sounds like him.',
      },
    ],
    [robin.id, catalogBookId('1004'), 'currently-reading', { dateStarted: daysBefore(today, 20), currentPercent: 40 }],
    [robin.id, catalogBookId('1005'), 'to-read', {}],

    [
      juniper.id,
      catalogBookId('1001'),
      'currently-reading',
      {
        dateStarted: daysBefore(today, 9),
        savedPages: [
          { day: daysBefore(today, 8), page: 14 },
          { day: daysBefore(today, 6), page: 33 },
          { day: daysBefore(today, 5), page: 52 },
          { day: daysBefore(today, 2), page: 70 },
          { day: daysBefore(today, 1), page: 87 },
        ],
        currentPage: 87,
      },
    ],
    [juniper.id, catalogBookId('1002'), 'to-read', {}],
    [juniper.id, catalogBookId('1010'), 'read', { dateRead: earlierThisYear(today, 40), rating: 3 }],
    [
      juniper.id,
      catalogBookId('1009'),
      'read',
      { dateRead: inYear(1, '11-02'), rating: 4, review: 'Better than I expected for homework.' },
    ],
    [juniper.id, catalogBookId('1005'), 'read', {}],

    [
      pip.id,
      catalogBookId('1007'),
      'read',
      {
        dateRead: earlierThisYear(today, 3),
        earlierReads: [inYear(1, '06-12')],
        rating: 5,
        review: 'The boat SINKS and then it floats!',
      },
    ],
    [pip.id, catalogBookId('1003'), 'read', { dateRead: earlierThisYear(today, 25), rating: 4 }],
    [pip.id, catalogBookId('1010'), 'read', { dateRead: inYear(2, '05-21') }],
    [pip.id, catalogBookId('1001'), 'to-read', {}],
    [
      pip.id,
      catalogBookId('1002'),
      'read',
      { dateRead: inYear(1, '09-30'), earlierReads: [inYear(2, '01-15'), null, null], rating: 5 },
    ],
    [
      pip.id,
      catalogBookId('1005'),
      'currently-reading',
      { dateStarted: daysBefore(today, 4), earlierReads: [inYear(1, '02-20')] },
    ],
  ];

  return shelved.map(([profileId, bookId, shelf, details], index) => ({
    ...details,
    id: fixedId(4, index + 1),
    profileId,
    bookId,
    shelf,
    dateAdded: details.dateStarted ?? (details.dateRead ? daysBefore(details.dateRead, 14) : daysBefore(today, 5)),
  }));
}

export function demoGoals(today: string): Goal[] {
  const year = Number(today.slice(0, 4));
  return [
    { profileId: READERS.robin.id, year, target: 20 },
    { profileId: READERS.pip.id, year, target: 12 },
    { profileId: READERS.juniper.id, year: year - 1, target: 15 },
  ];
}
