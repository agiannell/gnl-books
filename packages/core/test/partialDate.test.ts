import { describe, expect, it } from 'vitest';
import { finishColumns, inWords, isInFuture, readingDatesOf, startColumns, startsAfter } from '../src/partialDate';

const stored = (day: string | null, precision: 'year' | 'month' | 'day' | null) =>
  readingDatesOf({
    date_started: day,
    date_started_precision: precision,
    date_read: day,
    date_read_precision: precision,
  });

describe('readingDatesOf', () => {
  it.each([
    ['1998-01-01', 'year' as const, '1998'],
    ['1998-06-01', 'month' as const, '1998-06'],
    ['1998-06-14', 'day' as const, '1998-06-14'],
    ['1998-01-01', null, '1998-01-01'],
    [null, null, null],
    [null, 'year' as const, null],
  ])('reads %s with precision %s as %s', (day, precision, text) => {
    expect(stored(day, precision)).toEqual({ dateStarted: text, dateRead: text });
  });
});

describe('the columns a date is stored in', () => {
  it.each([
    ['1998', '1998-01-01', 'year'],
    ['1998-06', '1998-06-01', 'month'],
    ['1998-06-14', '1998-06-14', null],
    [null, null, null],
  ])('for %s are %s and %s', (text, day, precision) => {
    expect(startColumns(text)).toEqual({ date_started: day, date_started_precision: precision });
    expect(finishColumns(text)).toEqual({ date_read: day, date_read_precision: precision });
  });
});

describe('isInFuture', () => {
  it.each(['2025', '2026', '2026-11', '2026-12', '2026-12-15'])('accepts %s in December 2026', (date) => {
    expect(isInFuture(date, '2026-12-15')).toBe(false);
  });

  it.each(['2027', '2027-01', '2026-12-16'])('refuses %s in December 2026', (date) => {
    expect(isInFuture(date, '2026-12-15')).toBe(true);
  });

  it('accepts a year and a month on their first day', () => {
    expect(['2027', '2027-01'].filter((date) => isInFuture(date, '2027-01-01'))).toEqual([]);
  });
});

describe('startsAfter', () => {
  it.each([
    ['1998-06', '1998'],
    ['1998', '1998-06'],
    ['1998-06-14', '1998-06'],
    ['1998-06', '1998-06-01'],
    ['1998', '1998-01-01'],
    ['1998-12-31', '1998'],
    ['1998-06-14', '1998-06-14'],
    [null, '1998'],
    ['1998', null],
  ])('lets a start of %s come with a finish of %s', (started, finished) => {
    expect(startsAfter(started, finished)).toBe(false);
  });

  it.each([
    ['1999', '1998-06'],
    ['1998-07', '1998-06-30'],
    ['1998-07-01', '1998-06'],
    ['1999-01-01', '1998'],
    ['1998-06-15', '1998-06-14'],
  ])('finds no day for a start of %s and a finish of %s', (started, finished) => {
    expect(startsAfter(started, finished)).toBe(true);
  });
});

describe('inWords', () => {
  it.each([
    ['1998', '1998'],
    ['1998-06', 'Jun 1998'],
    ['1998-06-14', 'Jun 14, 1998'],
  ])('writes %s as %s', (date, text) => {
    expect(inWords(date)).toBe(text);
  });
});
