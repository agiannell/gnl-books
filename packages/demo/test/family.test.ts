import { describe, expect, it } from 'vitest';
import { demoShelves, lastUpdated } from '../src/family';

const finishYears = (today: string) => demoShelves(today).flatMap((e) => e.dateRead?.slice(0, 4) ?? []);

describe('lastUpdated', () => {
  const now = new Date('2030-01-01T08:00:00Z');

  it('is never later than now', () => {
    expect(lastUpdated({ dateRead: '2030-01-01', dateAdded: '2029-12-18' }, now)).toEqual(now);
  });

  it('is noon on the finish date once that has passed', () => {
    expect(lastUpdated({ dateRead: '2029-05-02', dateAdded: '2029-04-18' }, now)).toEqual(
      new Date('2029-05-02T12:00:00Z'),
    );
  });
});

describe('demoShelves', () => {
  it('has books finished this year even on 1 January', () => {
    expect(finishYears('2030-01-01')).toContain('2030');
  });

  it('never finishes a book in the future', () => {
    const dates = demoShelves('2030-01-01').flatMap((e) => e.dateRead ?? []);

    expect(dates.filter((date) => date > '2030-01-01')).toEqual([]);
  });

  it('has a read known by its year and one known by its month', () => {
    const dates = demoShelves('2030-06-15').flatMap((e) => e.earlierReads ?? []);

    expect(dates).toEqual(expect.arrayContaining(['2018', '2024-08']));
  });

  it('has books finished in two earlier years', () => {
    expect(finishYears('2030-06-15')).toEqual(expect.arrayContaining(['2029', '2028']));
  });
});
