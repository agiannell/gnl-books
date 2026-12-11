import { describe, expect, it } from 'vitest';
import { moveQuestion } from '../src/shelfMoves.ts';

describe('moveQuestion', () => {
  it('moves forward without asking', () => {
    expect(moveQuestion('TO_READ', 'CURRENTLY_READING')).toBeNull();
    expect(moveQuestion('TO_READ', 'READ')).toBeNull();
    expect(moveQuestion('CURRENTLY_READING', 'READ')).toBeNull();
  });

  it('has nothing to ask when the shelf does not change', () => {
    expect(moveQuestion('READ', 'READ')).toBeNull();
  });

  it('asks before moving back, naming both shelves', () => {
    expect(moveQuestion('CURRENTLY_READING', 'TO_READ')).toBe('Move it from Reading now to Want to read?');
  });

  it('warns that a book moved off Read no longer counts as read', () => {
    expect(moveQuestion('READ', 'TO_READ')).toBe('Move it from Read to Want to read? It won’t count as read any more.');
    expect(moveQuestion('READ', 'CURRENTLY_READING')).toBe('Move it from Read to Reading now? It won’t count as read any more.');
  });
});
