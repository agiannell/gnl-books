// US English like the words around them, not the browser's language.
const LANGUAGE = 'en-US';
const DAY = { year: 'numeric', month: 'short', day: 'numeric' } as const;

/** The day a moment falls on in the device's time zone, as "Feb 14, 2026". */
export const formatLocalDay = (iso: string) => new Date(iso).toLocaleDateString(LANGUAGE, DAY);

/** A moment's time of day in the device's time zone, as "3:45 PM". */
export const formatClockTime = (moment: Date) =>
  moment.toLocaleTimeString(LANGUAGE, { hour: 'numeric', minute: '2-digit' });

/**
 * `2026-02-14` as "Feb 14, 2026". The API sends calendar dates with no time or
 * zone, so the date is built and formatted in UTC: formatting in the browser's
 * zone would show the day before for anyone west of Greenwich.
 */
export function formatDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(LANGUAGE, { timeZone: 'UTC', ...DAY });
}

/** "Dog Man #2", "Dog Man #2.5", or just the series name when the position is unknown; null outside a series. */
export const seriesLabel = (book: { seriesName: string | null; seriesPosition: number | null }) =>
  book.seriesName && (book.seriesPosition === null ? book.seriesName : `${book.seriesName} #${book.seriesPosition}`);

/** A rating from 1 to 5 as filled and empty stars: 4 gives ★★★★☆. */
export const stars = (rating: number) => '★'.repeat(rating) + '☆'.repeat(5 - rating);
