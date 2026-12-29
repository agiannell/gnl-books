import { describe, expect, it, vi } from 'vitest';
import { formatClockTime, formatDate, formatLocalDay, stars } from '../src/format.ts';

const inTimeZone = <Result>(zone: string, read: () => Result) => {
  vi.stubEnv('TZ', zone);
  try {
    return read();
  } finally {
    vi.unstubAllEnvs();
  }
};

describe('formatLocalDay', () => {
  it.each([
    ['America/Los_Angeles', 'Nov 10, 2026'],
    ['Asia/Tokyo', 'Nov 11, 2026'],
  ])('writes the day it was in %s', (zone, text) => {
    expect(inTimeZone(zone, () => formatLocalDay('2026-11-11T02:00:00.000Z'))).toBe(text);
  });
});

describe('formatClockTime', () => {
  it.each([
    ['America/Los_Angeles', /^6:00\sPM$/],
    ['Asia/Tokyo', /^11:00\sAM$/],
  ])('writes the time it was in %s', (zone, text) => {
    expect(inTimeZone(zone, () => formatClockTime(new Date('2026-11-11T02:00:00.000Z')))).toMatch(text);
  });
});

describe('formatDate', () => {
  it.each([
    ['2026-02-14', 'Feb 14, 2026'],
    ['2026-01-01', 'Jan 1, 2026'],
    ['2026-12-31', 'Dec 31, 2026'],
    ['2024-02-29', 'Feb 29, 2024'],
    ['1998-06', 'Jun 1998'],
    ['1998', '1998'],
  ])('writes %s as %s', (date, text) => {
    expect(formatDate(date)).toBe(text);
  });

  // Built and written in UTC, so the day never shifts with the machine's zone.
  // (This only fails on a machine west of Greenwich if the zone leaks in.)
  it('keeps the day whatever the machine’s time zone is', () => {
    try {
      for (const zone of ['Pacific/Pago_Pago', 'UTC', 'Pacific/Kiritimati']) {
        vi.stubEnv('TZ', zone);
        expect(formatDate('2026-02-14')).toBe('Feb 14, 2026');
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('stars', () => {
  it.each([
    [1, '★☆☆☆☆'],
    [4, '★★★★☆'],
    [5, '★★★★★'],
  ])('shows %i as %s', (rating, text) => {
    expect(stars(rating)).toBe(text);
  });
});
