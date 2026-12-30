import type { BookPageQuery } from './queries.generated.ts';

/** One entry on the book page: what can be edited, and the book it is about. `sourceId` is null for a book entered by hand. */
export type BookPageEntry = NonNullable<NonNullable<BookPageQuery['profile']>['entry']>;

export type Read = BookPageEntry['reads'][number];
