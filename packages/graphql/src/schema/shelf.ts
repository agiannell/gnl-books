import {
  addRead,
  addToShelf,
  DateInFutureError,
  finishEntry,
  readAgain,
  removeRead,
  stopReadingAgain,
  ReadConflictError,
  undoMove,
  undoRemoval,
  updateRead,
  type Read,
  listProgressDays,
  logProgress,
  NotOnReadShelfError,
  NotStartedError,
  ProgressRejectedError,
  rateEntry,
  exportGoodreadsCsv,
  ExportTooLargeError,
  removeEntry,
  reviewEntry,
  setDateRead,
  setReadingDates,
  StartAfterFinishError,
  type ProgressDay,
  type ProgressSource,
  type ShelfEntry,
} from '@gnl-books/core';
import { MAX_PAGE, MAX_REVIEW_CHARACTERS } from '@gnl-books/limits';
import { GraphQLError } from 'graphql';
import { BookRef } from './books';
import { builder } from './builder';
import { badInput, changedEntry, conflict, foundEntry } from './errors';
import { MoveStateInput, SeenDatesInput, SeenReadInput, ShelfEnum } from './shelfInputs';
import {
  dateChange,
  readDates,
  requestedFinish,
  requireCalendarDate,
  requireId,
  requireMoveState,
  requirePercent,
  requireRating,
} from './validation';

export const ShelfEntryRef = builder.objectRef<ShelfEntry>('ShelfEntry');

// Which client logged it, for the progress log.
const ProgressSourceEnum = builder.enumType('ProgressSource', {
  values: {
    WEB: { value: 'web' },
    ALEXA: { value: 'alexa' },
    WIDGET: { value: 'widget' },
  } satisfies Record<string, { value: ProgressSource }>,
});

const ReadRef = builder.objectRef<Read>('Read');
ReadRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    dateStarted: t.string({ nullable: true, resolve: (read) => read.dateStarted }),
    dateRead: t.string({ nullable: true, resolve: (read) => read.dateRead }),
  }),
});

ShelfEntryRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    profileId: t.exposeID('profileId'),
    shelf: t.field({ type: ShelfEnum, resolve: (entry) => entry.shelf }),
    book: t.field({ type: BookRef, resolve: (entry) => entry.book }),
    rating: t.int({ nullable: true, resolve: (entry) => entry.rating }),
    review: t.string({ nullable: true, resolve: (entry) => entry.review }),
    // Calendar dates as strings; a start or finish can be just YYYY or YYYY-MM.
    dateAdded: t.exposeString('dateAdded'),
    dateStarted: t.string({ nullable: true, resolve: (entry) => entry.dateStarted }),
    dateRead: t.string({ nullable: true, resolve: (entry) => entry.dateRead }),
    readCount: t.exposeInt('readCount'),
    // Loaded with the entry, so asking for them on a whole shelf is not costed tenfold.
    reads: t.field({ type: [ReadRef], complexity: { field: 1, multiplier: 1 }, resolve: (entry) => entry.reads }),
    currentPage: t.int({ nullable: true, resolve: (entry) => entry.currentPage }),
    currentPercent: t.int({ nullable: true, resolve: (entry) => entry.currentPercent }),
    owned: t.exposeBoolean('owned'),
    tags: t.stringList({ resolve: (entry) => entry.tags }),
  }),
});

const ProgressDayRef = builder.objectRef<ProgressDay>('ProgressDay');
ProgressDayRef.implement({
  fields: (t) => ({
    day: t.exposeString('day'),
    page: t.exposeInt('page', { nullable: true }),
    percent: t.exposeInt('percent', { nullable: true }),
  }),
});

builder.queryFields((t) => ({
  // Its own root field: asked for under `shelf`, it would cost a database query for every book.
  readingProgress: t.field({
    type: [ProgressDayRef],
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id() },
    resolve: (_root, args, ctx) => listProgressDays(ctx.db, ctx.familyId!, String(args.shelfEntryId)),
  }),
}));

builder.mutationFields((t) => ({
  // Any signed-in family member may shelve for any profile (see PLAN.md: the
  // API cannot tell whose session it is). Both ids come from the client, so
  // the profile is checked against the caller's family and the book must exist.
  addToShelf: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      profileId: t.arg.id(),
      bookId: t.arg.id(),
      shelf: t.arg({ type: ShelfEnum }),
      dateRead: t.arg.string({ required: false }),
      dateUnknown: t.arg.boolean({ required: false }),
      // Left out by a page from before it, which is not the same as null: the page shows no read.
      seenRead: t.arg({ type: SeenReadInput, required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const finish = requestedFinish(args.shelf, args.dateRead?.trim() || undefined, args.dateUnknown ?? false);
      const profileId = String(args.profileId);
      const bookId = String(args.bookId);
      const seenRead = args.seenRead && { id: String(args.seenRead.id), ...readDates(args.seenRead) };
      try {
        const entry = await addToShelf(ctx.db, ctx.familyId!, profileId, bookId, args.shelf, finish, seenRead);
        if (!entry) throw new GraphQLError('Profile or book not found', { extensions: { code: 'NOT_FOUND' } });
        return entry;
      } catch (error) {
        if (error instanceof DateInFutureError || error instanceof StartAfterFinishError) throw badInput(error.message);
        if (error instanceof ReadConflictError) throw conflict(error);
        throw error;
      }
    },
  }),

  // Kept for one release, for pages opened before setReadingDates.
  setDateRead: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id(), dateRead: t.arg.string({ required: false }) },
    resolve: async (_root, args, ctx) => {
      const dateRead = args.dateRead?.trim() || null;
      if (dateRead !== null) requireCalendarDate(dateRead);
      try {
        return foundEntry(await setDateRead(ctx.db, ctx.familyId!, String(args.shelfEntryId), dateRead));
      } catch (error) {
        if (
          error instanceof DateInFutureError ||
          error instanceof NotOnReadShelfError ||
          error instanceof StartAfterFinishError
        ) {
          throw badInput(error.message);
        }
        throw error;
      }
    },
  }),

  setReadingDates: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      shelfEntryId: t.arg.id(),
      dateStarted: t.arg.string({ required: false }),
      dateRead: t.arg.string({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const dates = { dateStarted: dateChange(args.dateStarted), dateRead: dateChange(args.dateRead) };
      try {
        return foundEntry(await setReadingDates(ctx.db, ctx.familyId!, String(args.shelfEntryId), dates));
      } catch (error) {
        if (
          error instanceof DateInFutureError ||
          error instanceof NotOnReadShelfError ||
          error instanceof NotStartedError ||
          error instanceof StartAfterFinishError
        ) {
          throw badInput(error.message);
        }
        throw error;
      }
    },
  }),

  // The edits below act on an entry id from the client, which the data
  // layer checks belongs to the caller's family (another family's is NOT_FOUND).

  // A rating of 1 to 5, or null to clear it.
  rateBook: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id(), rating: t.arg.int({ required: false }) },
    resolve: async (_root, args, ctx) => {
      const rating = args.rating ?? null;
      if (rating !== null) requireRating(rating);
      return foundEntry(await rateEntry(ctx.db, ctx.familyId!, String(args.shelfEntryId), rating));
    },
  }),

  // The review text; blank clears it.
  reviewBook: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id(), review: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      const review = args.review.trim();
      if (review.length > MAX_REVIEW_CHARACTERS) throw badInput(`Review must be at most ${MAX_REVIEW_CHARACTERS} characters`);
      return foundEntry(await reviewEntry(ctx.db, ctx.familyId!, String(args.shelfEntryId), review || null));
    },
  }),

  // "I'm on page 120" (`page`), "I read 30 pages" (`pagesRead`) or "I'm at 40%" (`percent`):
  // exactly one. Appends to the progress log and moves the book's current page or percentage;
  // a to-read book becomes currently-reading, and a finished one is refused.
  logProgress: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      shelfEntryId: t.arg.id(),
      page: t.arg.int({ required: false }),
      pagesRead: t.arg.int({ required: false }),
      // A Float, so that 12.5 is refused in the same words as 101.
      percent: t.arg.float({ required: false }),
      source: t.arg({ type: ProgressSourceEnum }),
    },
    resolve: async (_root, args, ctx) => {
      const { page, pagesRead, percent, source } = args;
      if ([page, pagesRead, percent].filter((given) => given != null).length !== 1) {
        throw badInput('Give exactly one of page, pagesRead and percent');
      }
      if (page != null && (page < 0 || page > MAX_PAGE)) throw badInput(`Page must be 0 to ${MAX_PAGE}`);
      if (pagesRead != null && (pagesRead < 1 || pagesRead > MAX_PAGE)) throw badInput(`Pages read must be 1 to ${MAX_PAGE}`);
      const input =
        percent != null
          ? { percent: requirePercent(percent), source }
          : page != null
            ? { page, source }
            : { pagesRead: pagesRead!, source };
      try {
        return foundEntry(await logProgress(ctx.db, ctx.familyId!, String(args.shelfEntryId), input));
      } catch (error) {
        if (error instanceof ProgressRejectedError) throw badInput(error.message);
        throw error;
      }
    },
  }),

  // Moves the book to "read", adding a read. `dateRead` can be a year, month or day
  // (default: today in the family's zone); the future is refused.
  finishBook: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      shelfEntryId: t.arg.id(),
      dateRead: t.arg.string({ required: false }),
      rating: t.arg.int({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const dateRead = args.dateRead?.trim() || undefined;
      if (dateRead !== undefined) requireCalendarDate(dateRead);
      const rating = args.rating ?? undefined;
      if (rating !== undefined) requireRating(rating);
      try {
        return foundEntry(await finishEntry(ctx.db, ctx.familyId!, String(args.shelfEntryId), { dateRead, rating }));
      } catch (error) {
        if (error instanceof DateInFutureError || error instanceof StartAfterFinishError) throw badInput(error.message);
        throw error;
      }
    },
  }),

  readAgain: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id() },
    resolve: (_root, args, ctx) => changedEntry(() => readAgain(ctx.db, ctx.familyId!, String(args.shelfEntryId))),
  }),

  stopReadingAgain: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { shelfEntryId: t.arg.id() },
    resolve: (_root, args, ctx) => changedEntry(() => stopReadingAgain(ctx.db, ctx.familyId!, String(args.shelfEntryId))),
  }),

  undoMove: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      shelfEntryId: t.arg.id(),
      before: t.arg({ type: MoveStateInput }),
      after: t.arg({ type: MoveStateInput }),
    },
    resolve: (_root, args, ctx) => {
      const entryId = requireId(args.shelfEntryId);
      const before = requireMoveState(args.before);
      const after = requireMoveState(args.after);
      return changedEntry(() => undoMove(ctx.db, ctx.familyId!, entryId, before, after));
    },
  }),

  addRead: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      shelfEntryId: t.arg.id(),
      dateStarted: t.arg.string({ required: false }),
      dateRead: t.arg.string({ required: false }),
    },
    resolve: (_root, args, ctx) => {
      const dates = { dateStarted: dateChange(args.dateStarted), dateRead: dateChange(args.dateRead) };
      return changedEntry(() => addRead(ctx.db, ctx.familyId!, String(args.shelfEntryId), dates));
    },
  }),

  setReadDates: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: {
      readId: t.arg.id(),
      dateStarted: t.arg.string({ required: false }),
      dateRead: t.arg.string({ required: false }),
    },
    resolve: (_root, args, ctx) => {
      const dates = { dateStarted: dateChange(args.dateStarted), dateRead: dateChange(args.dateRead) };
      return changedEntry(() => updateRead(ctx.db, ctx.familyId!, String(args.readId), dates), 'Read not found');
    },
  }),

  // No PIN: moving a book off Read removes a read without one too.
  removeRead: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { readId: t.arg.id(), seenDates: t.arg({ type: SeenDatesInput, required: false }) },
    resolve: (_root, args, ctx) => {
      const seen = args.seenDates ? readDates(args.seenDates) : undefined;
      return changedEntry(() => removeRead(ctx.db, ctx.familyId!, String(args.readId), seen), 'Read not found');
    },
  }),

  // Takes a book off a profile's shelf, with its reading history. Parent-only
  // (removing is behind the PIN, see PLAN.md); the book itself stays in the library.
  removeFromShelf: t.boolean({
    authScopes: { isParent: true },
    args: { shelfEntryId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      if (!(await removeEntry(ctx.db, ctx.familyId!, String(args.shelfEntryId)))) {
        throw new GraphQLError('Shelf entry not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return true;
    },
  }),

  // No PIN, as it only puts back what was there.
  undoRemoval: t.field({
    type: ShelfEntryRef,
    authScopes: { inFamily: true },
    args: { profileId: t.arg.id(), bookId: t.arg.id(), shelfEntryId: t.arg.id() },
    resolve: (_root, args, ctx) =>
      changedEntry(() =>
        undoRemoval(ctx.db, ctx.familyId!, String(args.profileId), String(args.bookId), String(args.shelfEntryId)),
      ),
  }),

  // One profile's whole shelf as a Goodreads import file. Parent-only (see
  // PLAN.md); the browser turns the string into a download.
  exportGoodreadsCsv: t.string({
    authScopes: { isParent: true },
    args: { profileId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      try {
        const csv = await exportGoodreadsCsv(ctx.db, ctx.familyId!, String(args.profileId));
        if (csv === undefined) throw new GraphQLError('Profile not found', { extensions: { code: 'NOT_FOUND' } });
        return csv;
      } catch (error) {
        if (error instanceof ExportTooLargeError) {
          throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
        }
        throw error;
      }
    },
  }),
}));
