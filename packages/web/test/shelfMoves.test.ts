import { describe, expect, it } from 'vitest';
import { moveQuestion } from '../src/shelfMoves.ts';

describe('moveQuestion', () => {
  const once = { dateRead: null, readCount: 1 };

  it('moves forward without asking', () => {
    expect(moveQuestion('TO_READ', 'CURRENTLY_READING', once)).toBeNull();
    expect(moveQuestion('TO_READ', 'READ', once)).toBeNull();
    expect(moveQuestion('CURRENTLY_READING', 'READ', once)).toBeNull();
  });

  it('has nothing to ask when the shelf does not change', () => {
    expect(moveQuestion('READ', 'READ', once)).toBeNull();
  });

  it('asks before moving back, naming both shelves', () => {
    expect(moveQuestion('CURRENTLY_READING', 'TO_READ', once)).toBe('Move it from Reading now to Want to read?');
  });

  it('warns that a book moved off Read no longer counts as read', () => {
    expect(moveQuestion('READ', 'TO_READ', once)).toBe('Move it from Read to Want to read? It won’t count as read any more.');
    expect(moveQuestion('READ', 'CURRENTLY_READING', once)).toBe('Move it from Read to Reading now? It won’t count as read any more.');
  });

  it('names the finish date that will be removed', () => {
    expect(moveQuestion('READ', 'TO_READ', { dateRead: '2026-02-14', readCount: 1 })).toBe(
      'Move it from Read to Want to read? It won’t count as read any more, and its finish date, Feb 14, 2026, will be removed.',
    );
  });

  it.each([
    ['2026-02-14', 'Only the latest, finished Feb 14, 2026, will be removed.'],
    [null, 'Only the latest will be removed.'],
  ])('says only the latest read goes for a book read more than once, finished %j', (dateRead, removed) => {
    expect(moveQuestion('READ', 'TO_READ', { dateRead, readCount: 3 })).toBe(
      `Move it from Read to Want to read? It has been read 3 times. ${removed}`,
    );
  });
});
