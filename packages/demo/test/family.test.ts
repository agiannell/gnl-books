import { describe, expect, it } from 'vitest';
import { demoShelves } from '../src/family';

const finishYears = (today: string) => demoShelves(today).flatMap((e) => e.dateRead?.slice(0, 4) ?? []);

describe('demoShelves', () => {
  it('has books finished this year even on 1 January', () => {
    expect(finishYears('2030-01-01')).toContain('2030');
  });

  it('never finishes a book in the future', () => {
    const dates = demoShelves('2030-01-01').flatMap((e) => e.dateRead ?? []);

    expect(dates.filter((date) => date > '2030-01-01')).toEqual([]);
  });

  it('has books finished in two earlier years', () => {
    expect(finishYears('2030-06-15')).toEqual(expect.arrayContaining(['2029', '2028']));
  });
});
