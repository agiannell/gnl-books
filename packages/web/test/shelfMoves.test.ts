import { describe, expect, it } from 'vitest';
import { moveQuestion } from '../src/shelfMoves.ts';

describe('moveQuestion', () => {
  it('moves forward without asking', () => {
    expect(moveQuestion('TO_READ', 'CURRENTLY_READING')).toBeNull();
    expect(moveQuestion('TO_READ', 'READ')).toBeNull();
    expect(moveQuestion('CURRENTLY_READING', 'READ')).toBeNull();
  });

  it('asks before moving back, naming both shelves', () => {
    expect(moveQuestion('CURRENTLY_READING', 'TO_READ')).toBe('Move it from Reading now to Want to read?');
  });

  it('warns that a book moved off Read stops counting toward the goal', () => {
    for (const to of ['TO_READ', 'CURRENTLY_READING'] as const) {
      expect(moveQuestion('READ', to)).toMatch(/^Move it from Read to .+\? It will stop counting toward this year’s reading goal\.$/);
    }
  });
});
