/**
 * Start and finish dates can be known to the year, month or day. The database keeps the first
 * day with a precision beside it, and everything else uses `1998`, `1998-06` or `1998-06-14`.
 */
import { sql, type RawBuilder } from 'kysely';
import type { Reads } from './schema';

// Null means a full date.
type Precision = Reads['date_read_precision'];

interface StoredDates {
  date_started: string | null;
  date_started_precision: Precision;
  date_read: string | null;
  date_read_precision: Precision;
}

function toPartialDate(firstDay: string | null, precision: Precision): string | null {
  if (firstDay === null) return null;
  if (precision === 'year') return firstDay.slice(0, 4);
  return precision === 'month' ? firstDay.slice(0, 7) : firstDay;
}

export const readingDatesOf = (row: StoredDates) => ({
  dateStarted: toPartialDate(row.date_started, row.date_started_precision),
  dateRead: toPartialDate(row.date_read, row.date_read_precision),
});

export const isFullDate = (date: string) => date.length === 'YYYY-MM-DD'.length;

const firstDayOf = (date: string) => `${date}${'-01-01'.slice(date.length - 'YYYY'.length)}`;

const precisionOf = (date: string): Precision => {
  if (isFullDate(date)) return null;
  return date.length === 'YYYY'.length ? 'year' : 'month';
};

/** A date as text, or a SQL expression for a full one. */
type DateToStore = string | RawBuilder<string> | null;

const toColumns = (date: DateToStore) =>
  typeof date === 'string'
    ? { day: firstDayOf(date), precision: precisionOf(date) }
    : { day: date, precision: null };

export function startColumns(date: DateToStore) {
  const { day, precision } = toColumns(date);
  return { date_started: day, date_started_precision: precision };
}

export function finishColumns(date: DateToStore) {
  const { day, precision } = toColumns(date);
  return { date_read: day, date_read_precision: precision };
}

export const startedUnlessSet = (today: RawBuilder<string>) => ({
  date_started: sql<string>`coalesce(date_started, ${today})`,
  date_started_precision: sql<Precision>`case when date_started is not null then date_started_precision end`,
});

type AllOrNone<Columns> = Columns | { [Column in keyof Columns]?: never };

/** For an update that may leave a date alone: one it sets comes with its precision. */
export type DateColumns = AllOrNone<ReturnType<typeof startColumns> | ReturnType<typeof startedUnlessSet>> &
  AllOrNone<ReturnType<typeof finishColumns>>;

// A less exact date is a prefix of its days, so it sorts after today only if they all do.
export const isInFuture = (date: string, today: string) => date > today;

/** Whether every day the start could be is after every day the finish could be. */
export function startsAfter(started: string | null, finished: string | null): boolean {
  if (started === null || finished === null) return false;
  const shared = Math.min(started.length, finished.length);
  return started.slice(0, shared) > finished.slice(0, shared);
}

/** As the web app shows dates. */
export const inWords = (date: string) =>
  new Date(date).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    ...(date.length > 'YYYY'.length && { month: 'short' }),
    ...(isFullDate(date) && { day: 'numeric' }),
  });
