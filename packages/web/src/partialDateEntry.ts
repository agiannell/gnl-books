import type { DateField } from './DatesForm.tsx';
import { isFullDate } from './format.ts';

export type DateForm = 'month' | 'day';

/** `month` is `01` to `12` and `day` a full date; any of the three can be empty. */
export interface DateEntry {
  form: DateForm;
  year: string;
  month: string;
  day: string;
}

export function entryFor(date: string | null, emptyForm: DateForm): DateEntry {
  const empty = { year: '', month: '', day: '' };
  if (!date) return { ...empty, form: emptyForm };
  if (isFullDate(date)) return { ...empty, form: 'day', day: date };
  return { ...empty, form: 'month', year: date.slice(0, 4), month: date.slice(5, 7) };
}

type EnteredDate = { date: string | null } | { problem: string };

/** `halfTyped` is the day field's `validity.badInput`: its value then reads as empty, so the entry cannot tell. */
export function entryDate({ form, year, month, day }: DateEntry, halfTyped = false): EnteredDate {
  if (halfTyped) return { problem: 'Finish the date, or empty it' };
  if (form === 'day') return { date: day || null };
  const written = year.trim();
  if (!written) return month ? { problem: 'Enter the year that goes with the month' } : { date: null };
  if (!/^\d{4}$/.test(written)) return { problem: 'The year needs four digits, like 1998' };
  return { date: month ? `${written}-${month}` : written };
}

export function otherForm(entry: DateEntry): DateEntry {
  if (entry.form === 'month') return { ...entry, form: 'day', day: '' };
  if (!entry.day) return { ...entry, form: 'month' };
  return { form: 'month', year: entry.day.slice(0, 4), month: entry.day.slice(5, 7), day: '' };
}

/** A year or month was given, and then the exact day that was switched to was left empty. */
export const dayMissing = ({ form, year, month, day }: DateEntry) =>
  form === 'day' && !day && Boolean(year.trim() || month);

// The API's refusal says which date only in its words.
export function dateRefusedAsFuture(message: string): DateField | null {
  const event = /cannot be (started|finished) on a day that has not happened yet/.exec(message)?.[1];
  if (!event) return null;
  return event === 'started' ? 'dateStarted' : 'dateRead';
}
