/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { confettiColor, goalStep, isJustFinished } from '../src/celebration.ts';

describe('isJustFinished', () => {
  const read = (dateRead: string | null) => ({ shelf: 'READ' as const, dateRead });

  it('is true for a book put on Read with today’s date', () => {
    expect(isJustFinished(read('2026-12-15'), '2026-12-15')).toBe(true);
  });

  it('is true when midnight passed between asking for today and saving', () => {
    expect(isJustFinished(read('2026-12-16'), '2026-12-15')).toBe(true);
  });

  it.each([['2026-12-14'], [null]])('is false for a finish date of %s', (dateRead) => {
    expect(isJustFinished(read(dateRead), '2026-12-15')).toBe(false);
  });

  it.each([
    ['2026', '2026-12-15'],
    ['2026-12', '2026-12-15'],
    ['2027', '2027-01-01'],
    ['2026-12', '2026-12-01'],
  ])('is false for a finish known only as %s, on %s', (dateRead, today) => {
    expect(isJustFinished(read(dateRead), today)).toBe(false);
  });

  it('is false for a book that is not on Read', () => {
    expect(isJustFinished({ shelf: 'TO_READ', dateRead: '2026-12-15' }, '2026-12-15')).toBe(false);
  });
});

describe('goalStep', () => {
  const goal = (booksRead: number, over = {}) => ({ year: 2026, target: 5, booksRead, ...over });

  it('gives the numbers before and after', () => {
    expect(goalStep(goal(2), goal(3))).toEqual({ year: 2026, target: 5, from: 2, to: 3, reached: false });
  });

  it('says the goal is reached by the book that gets there', () => {
    expect(goalStep(goal(4), goal(5))!.reached).toBe(true);
  });

  it('does not say so again for a goal already passed', () => {
    expect(goalStep(goal(5), goal(6))!.reached).toBe(false);
  });

  it.each([
    ['the count did not go up', goal(2)],
    ['the goal is another year’s', goal(3, { year: 2027 })],
    ['the goal could not be read again', null],
  ])('is nothing when %s', (_name, after) => {
    expect(goalStep(goal(2), after)).toBeNull();
  });
});

describe('confettiColor', () => {
  it.each([
    ['#3366cc', false],
    ['#3366cc', true],
  ])('keeps %s when it shows (dark: %s)', (color, dark) => {
    expect(confettiColor(color, dark)).toBe(color);
  });

  it.each([
    [null, false],
    ['#fffff0', false],
    ['#1a1a1a', true],
  ])('drops %s (dark: %s)', (color, dark) => {
    expect(confettiColor(color, dark)).toBeNull();
  });
});

describe('the celebration’s animations', () => {
  // Vitest empties imported stylesheets, so read the file; tests always run from the repo root.
  const css = readFileSync('packages/web/src/index.css', 'utf8');
  const outsideNoPreference = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, '');

  it('only run when the device has not asked for reduced motion', () => {
    expect(css).toMatch(/animation: confetti-fall/);
    expect(outsideNoPreference).not.toMatch(/animation:/);
  });

  it('leave no confetti on screen under reduced motion', () => {
    expect(outsideNoPreference).toMatch(/\.confetti \{\s*display: none;/);
  });
});
