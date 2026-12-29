import type { Shelf } from '@gnl-books/core';
import { builder } from './builder';

// Goodreads' shelf names contain hyphens, which a GraphQL enum name cannot, so
// the names are spelled out and the stored values stay Goodreads' own.
export const ShelfEnum = builder.enumType('Shelf', {
  values: {
    TO_READ: { value: 'to-read' },
    CURRENTLY_READING: { value: 'currently-reading' },
    READ: { value: 'read' },
  } satisfies Record<string, { value: Shelf }>,
});

export const SeenReadInput = builder.inputType('SeenReadInput', {
  fields: (t) => ({
    id: t.id(),
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
  }),
});

export const SeenDatesInput = builder.inputType('SeenDatesInput', {
  fields: (t) => ({
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
  }),
});

export const MoveStateInput = builder.inputType('MoveStateInput', {
  fields: (t) => ({
    shelf: t.field({ type: ShelfEnum }),
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
    currentPage: t.int({ required: false }),
    currentPercent: t.int({ required: false }),
    reads: t.field({ type: [SeenReadInput] }),
  }),
});
