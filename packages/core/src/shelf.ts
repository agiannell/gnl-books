import { randomUUID } from 'node:crypto';
import { MAX_PAGE } from '@gnl-books/limits';
import { sql } from 'kysely';
import { withTransaction, type Db } from './db';
import { DEFAULT_TIMEZONE, getFamilyTimezone } from './families';
import { isUuid } from './ids';
import { errorFields, writeLog } from './log';
import {
  finishColumns,
  inWords,
  isInFuture,
  readingDatesOf,
  startColumns,
  startedUnlessSet,
  startsAfter,
  type DateColumns,
} from './partialDate';
import {
  changeRead,
  dateColumns,
  deleteRead,
  entryIdOfRead,
  findLatestRead,
  findRead,
  findReads,
  followReads,
  insertRead,
  ReadConflictError,
  readsOfEntries,
  recordLegacyReads,
  requireRoomForRead,
  sameDates,
  type Read,
  type ReadDates,
  type ReadingDates,
} from './reads';

export const SHELVES = ['to-read', 'currently-reading', 'read'] as const;
/** Goodreads' own `Exclusive Shelf` values, so the CSV export is a pass-through. */
export type Shelf = (typeof SHELVES)[number];

/** A book as we hold it. Unlike a search hit, it always has our id, and a hand-entered book has no source id. */
export interface StoredBook {
  id: string;
  sourceId: string | null;
  title: string;
  subtitle: string | null;
  authors: string[];
  isbn13: string | null;
  isbn10: string | null;
  pages: number | null;
  releaseYear: number | null;
  coverUrl: string | null;
  seriesName: string | null;
  seriesPosition: number | null;
  description: string | null;
  publisher: string | null;
  binding: string | null;
}

export interface ShelfEntry {
  id: string;
  profileId: string;
  shelf: Shelf;
  rating: number | null;
  review: string | null;
  /** `YYYY-MM-DD`, the calendar date as stored. */
  dateAdded: string;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as is `dateRead`. */
  dateStarted: string | null;
  dateRead: string | null;
  readCount: number;
  currentPage: number | null;
  currentPercent: number | null;
  owned: boolean;
  tags: string[];
  /** Latest first. */
  reads: Read[];
  book: StoredBook;
}

/** One query shape for every read, so an entry always comes back with its book. */
function entries(db: Db) {
  return db
    .selectFrom('shelf_entries as e')
    .innerJoin('books as b', 'b.id', 'e.book_id')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .where('e.removed_at', 'is', null)
    .select([
      'e.id',
      'e.profile_id',
      'e.shelf',
      'e.rating',
      'e.review',
      'e.date_added',
      'e.date_started',
      'e.date_started_precision',
      'e.date_read',
      'e.date_read_precision',
      'e.read_count',
      'e.current_page',
      'e.current_percent',
      'e.owned',
      'e.tags',
      'b.id as book_id',
      'b.source_id',
      'b.title',
      'b.subtitle',
      'b.authors',
      'b.isbn13',
      'b.isbn10',
      'b.pages',
      'b.release_year',
      'b.cover_url',
      'b.series_name',
      'b.series_position',
      'b.description',
      'b.publisher',
      'b.binding',
    ]);
}

type EntryRow = Awaited<ReturnType<ReturnType<typeof entries>['executeTakeFirstOrThrow']>>;

// Code from before percentages saves only pages, so where an entry has both, the page is the newer.
const percentInForce = (page: number | null, percent: number | null) => (page === null ? percent : null);

const toEntry = (row: EntryRow): Omit<ShelfEntry, 'reads'> => ({
  id: row.id,
  profileId: row.profile_id,
  shelf: row.shelf,
  rating: row.rating,
  review: row.review,
  dateAdded: row.date_added,
  ...readingDatesOf(row),
  readCount: row.read_count,
  currentPage: row.current_page,
  currentPercent: percentInForce(row.current_page, row.current_percent),
  owned: row.owned,
  tags: row.tags,
  book: toBook({ ...row, id: row.book_id }),
});

async function withReads(db: Db, familyId: string, rows: EntryRow[]): Promise<ShelfEntry[]> {
  const found = rows.map(toEntry);
  const reads = await readsOfEntries(db, familyId, found);
  return found.map((entry) => {
    const own = reads.get(entry.id)!;
    // With no read, a finish date still stored was left behind by an earlier move off Read.
    return { ...entry, dateRead: own.length === 0 ? null : entry.dateRead, reads: own };
  });
}

async function getEntry(db: Db, familyId: string, entryId: string): Promise<ShelfEntry> {
  const row = await entries(db).where('e.id', '=', entryId).executeTakeFirstOrThrow();
  const [entry] = await withReads(db, familyId, [row]);
  return entry!;
}

type BookRow = Pick<
  Awaited<ReturnType<ReturnType<typeof entries>['executeTakeFirstOrThrow']>>,
  | 'source_id'
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'isbn13'
  | 'isbn10'
  | 'pages'
  | 'release_year'
  | 'cover_url'
  | 'series_name'
  | 'series_position'
  | 'description'
  | 'publisher'
  | 'binding'
> & { id: string };

const toBook = (row: BookRow): StoredBook => ({
  id: row.id,
  sourceId: row.source_id,
  title: row.title,
  subtitle: row.subtitle,
  authors: row.authors,
  isbn13: row.isbn13,
  isbn10: row.isbn10,
  pages: row.pages,
  releaseYear: row.release_year,
  coverUrl: row.cover_url,
  seriesName: row.series_name,
  // numeric comes back as text padded to the column's scale ("2.500000").
  seriesPosition: row.series_position === null ? null : Number(row.series_position),
  description: row.description,
  publisher: row.publisher,
  binding: row.binding,
});

/**
 * Today's calendar date in the family's zone, as a SQL expression. The database
 * clock is UTC, so `current_date` would date an evening finish tomorrow. Every
 * date the app stamps must come through here.
 */
export const localToday = (timezone: string | null) =>
  sql<string>`(now() at time zone ${timezone ?? DEFAULT_TIMEZONE})::date`;

async function todayIn(db: Db, timezone: string | null): Promise<string> {
  const { rows } = await sql<{ today: string }>`select ${localToday(timezone)} as today`.execute(db);
  return rows[0]!.today;
}

export async function getFamilyToday(db: Db, familyId: string): Promise<string> {
  return todayIn(db, await getFamilyTimezone(db, familyId));
}

export type Finish = 'today' | 'unknown' | { dateRead: string };

export class DateInFutureError extends Error {
  constructor(event: 'started' | 'finished' = 'finished') {
    super(`A book cannot be ${event} on a day that has not happened yet`);
    this.name = 'DateInFutureError';
  }
}

async function refuseFutureDate(
  trx: Db,
  date: string,
  timezone: string | null,
  event?: 'started' | 'finished',
): Promise<void> {
  if (isInFuture(date, await todayIn(trx, timezone))) throw new DateInFutureError(event);
}

export class StartAfterFinishError extends Error {
  constructor(started: string, finished: string, given: 'start' | 'finish' | 'both') {
    super(
      {
        start: `This book was finished on ${inWords(finished)}, so it cannot be started after that`,
        finish: `This book was started on ${inWords(started)}, so it cannot be finished before that`,
        both: `The start date, ${inWords(started)}, cannot be after the finish date, ${inWords(finished)}`,
      }[given],
    );
    this.name = 'StartAfterFinishError';
  }
}

// Only a date being given is refused, so an entry already out of order stays usable.
function refuseStartAfterFinish(given: ReadingDates, recorded: Pick<ShelfEntry, 'dateStarted' | 'dateRead'>): void {
  if (!given.dateStarted && !given.dateRead) return;
  const started = given.dateStarted === undefined ? recorded.dateStarted : given.dateStarted;
  const finished = given.dateRead === undefined ? recorded.dateRead : given.dateRead;
  if (!started || !finished || !startsAfter(started, finished)) return;
  const which = given.dateStarted && given.dateRead ? 'both' : given.dateStarted ? 'start' : 'finish';
  throw new StartAfterFinishError(started, finished, which);
}

async function addFinishedRead(
  trx: Db,
  entry: { id: string; timezone: string | null; dateStarted: string | null },
  readId: string,
  finish: Finish,
): Promise<void> {
  const dateRead =
    finish === 'unknown' ? null : finish === 'today' ? await todayIn(trx, entry.timezone) : finish.dateRead;
  const dateStarted = startsAfter(entry.dateStarted, dateRead) ? null : entry.dateStarted;
  await insertRead(trx, entry.id, { id: readId, dateStarted, dateRead });
  await followReads(trx, entry.id, 'read');
}

async function removeOnlyRead(
  trx: Db,
  entryId: string,
  shelf: Shelf,
  seenRead: Read | null | undefined,
): Promise<void> {
  const [only, another] = await findReads(trx, entryId);
  if (another) {
    throw new ReadConflictError(
      'This book has been read more than once, so it stays on Read. Remove a read on the book’s page instead',
    );
  }
  if (only && seenRead !== undefined && !(seenRead?.id === only.id && sameDates(seenRead, only))) {
    throw new ReadConflictError('This book was finished or changed since you opened it, so it was not moved');
  }
  if (only) await deleteRead(trx, only.id);
  await followReads(trx, entryId, shelf);
}

// Also run before a removed entry is deleted, so that a refused add deletes nothing.
async function findReaderToAddFor(db: Db, familyId: string, profileId: string, bookId: string, finish: Finish) {
  const profile = await db
    .selectFrom('profiles as p')
    .innerJoin('families as f', 'f.id', 'p.family_id')
    .select(['p.id', 'f.timezone'])
    .where('p.id', '=', profileId)
    .where('p.family_id', '=', familyId)
    .executeTakeFirst();
  const book = await db.selectFrom('books').select('id').where('id', '=', bookId).executeTakeFirst();
  if (!profile || !book) return undefined;
  if (typeof finish === 'object') await refuseFutureDate(db, finish.dateRead, profile.timezone);
  return profile;
}

const findEntryOfBook = (db: Db, familyId: string, profileId: string, bookId: string) =>
  db
    .selectFrom('shelf_entries as e')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select([
      'e.id',
      'e.shelf',
      'e.date_started',
      'e.date_started_precision',
      'e.date_read',
      'e.date_read_precision',
      'e.removed_at',
    ])
    .where('p.family_id', '=', familyId)
    .where('e.profile_id', '=', profileId)
    .where('e.book_id', '=', bookId)
    .executeTakeFirst();

/**
 * Puts a book on a profile's shelf, or moves it if it is already on one (a
 * profile has one entry per book). Moving to "currently-reading" stamps the
 * start date the first time. Moving to "read" adds a read, dated today unless
 * told otherwise; moving off it removes the only one, and is refused when there
 * are several. `seenRead` is the read the caller was shown as the one to go, or
 * null for none; a move that would remove any other is refused.
 *
 * Returns undefined when the profile is not in this family or the book does not
 * exist, so another family's profile is indistinguishable from a missing one.
 */
export async function addToShelf(
  db: Db,
  familyId: string,
  profileId: string,
  bookId: string,
  shelf: Shelf,
  finish: Finish = 'today',
  seenRead?: Read | null,
): Promise<ShelfEntry | undefined> {
  if (!isUuid(profileId) || !isUuid(bookId)) return undefined;
  const readId = randomUUID();
  let triedInsert = false;
  const move = () =>
    withTransaction(db, async (trx): Promise<ShelfEntry | 'removed' | undefined> => {
      triedInsert = false;
      const profile = await findReaderToAddFor(trx, familyId, profileId, bookId, finish);
      if (!profile) return undefined;
      const today = localToday(profile.timezone);
      const givenDate = typeof finish === 'object' ? finish.dateRead : undefined;

      const existing = await findEntryOfBook(trx, familyId, profileId, bookId);
      if (existing?.removed_at) return 'removed';

      let id = existing?.id;
      if (!existing) {
        id = randomUUID();
        triedInsert = true;
        await trx
          .insertInto('shelf_entries')
          .values({
            id,
            profile_id: profileId,
            book_id: bookId,
            shelf,
            ...startColumns(shelf === 'currently-reading' ? today : null),
            ...finishColumns(shelf === 'read' && finish !== 'unknown' ? (givenDate ?? today) : null),
            date_added: today,
            read_count: shelf === 'read' ? 1 : 0,
          })
          .execute();
        if (shelf === 'read') {
          const dateRead = finish === 'unknown' ? null : (givenDate ?? today);
          await insertRead(trx, id, { id: readId, dateStarted: null, dateRead });
        }
      } else if (existing.shelf !== shelf) {
        if (shelf === 'read') {
          const { dateStarted } = readingDatesOf(existing);
          // A book on Want to read shows no start date, so a refusal over one could not be acted on.
          if (existing.shelf !== 'to-read') {
            refuseStartAfterFinish({ dateRead: givenDate }, { dateStarted, dateRead: null });
          }
          const entry = { id: existing.id, timezone: profile.timezone, dateStarted };
          await addFinishedRead(trx, entry, readId, finish);
        } else if (existing.shelf === 'read') {
          await removeOnlyRead(trx, existing.id, shelf, seenRead);
        }
        await trx
          .updateTable('shelf_entries')
          .set({
            shelf,
            updated_at: sql`now()`,
            ...(shelf === 'currently-reading' && startedUnlessSet(today)),
          })
          .where('id', '=', existing.id)
          .execute();
      }

      return getEntry(trx, familyId, id!);
    });

  const attempt = async (): Promise<ShelfEntry | undefined> => {
    const shelved = await findEntryOfBook(db, familyId, profileId, bookId);
    if (shelved?.removed_at) {
      if (!(await findReaderToAddFor(db, familyId, profileId, bookId, finish))) return undefined;
      await deleteRemovedEntries(db, familyId, [shelved.id], { onlyExpired: false });
    } else if (shelved) {
      await recordLegacyReads(db, familyId, [shelved.id]);
    }

    const added = await move();
    // Removed since the look above, so go around again to delete it.
    return added === 'removed' ? attempt() : added;
  };

  try {
    return await attempt();
  } catch (err) {
    // 23505: another request added this book between our read and our insert, so
    // running again finds its entry. Not part of the shared retry policy, because
    // elsewhere a duplicate key is a real error. Once only.
    if (!triedInsert || (err as { code?: unknown }).code !== '23505') throw err;
    return attempt();
  }
}

/** The columns the edit operations change. */
type EntryChanges = DateColumns & {
  shelf?: Shelf;
  rating?: number | null;
  review?: string | null;
  current_page?: number | null;
  current_percent?: number | null;
};

/** What an edit gets to see of the entry it is changing, read in the same transaction. */
interface EntryState {
  timezone: string | null;
  shelf: Shelf;
  dateStarted: string | null;
  dateRead: string | null;
  currentPage: number | null;
  currentPercent: number | null;
  /** The book's page count, when known. */
  bookPages: number | null;
}

/**
 * Loads an entry only if it belongs to this family, applies the changes `edit`
 * returns, and returns the entry as it now is. An entry id comes from a client,
 * so another family's entry is the same as a missing one (undefined). `edit`
 * returns undefined, before writing, when what it was to change is missing.
 */
async function editEntry(
  db: Db,
  familyId: string,
  entryId: string,
  edit: (trx: Db, state: EntryState) => Promise<EntryChanges | undefined>,
): Promise<ShelfEntry | undefined> {
  if (!isUuid(entryId)) return undefined;
  return withTransaction(db, async (trx) => {
    const owned = await trx
      .selectFrom('shelf_entries as e')
      .innerJoin('profiles as p', 'p.id', 'e.profile_id')
      .innerJoin('families as f', 'f.id', 'p.family_id')
      .innerJoin('books as b', 'b.id', 'e.book_id')
      .select([
        'f.timezone',
        'e.shelf',
        'e.date_started',
        'e.date_started_precision',
        'e.date_read',
        'e.date_read_precision',
        'e.current_page',
        'e.current_percent',
        'b.pages',
      ])
      .where('e.id', '=', entryId)
      .where('p.family_id', '=', familyId)
      .where('e.removed_at', 'is', null)
      .executeTakeFirst();
    if (!owned) return undefined;

    const changes = await edit(trx, {
      timezone: owned.timezone,
      shelf: owned.shelf,
      ...readingDatesOf(owned),
      currentPage: owned.current_page,
      currentPercent: percentInForce(owned.current_page, owned.current_percent),
      bookPages: owned.pages,
    });
    if (!changes) return undefined;
    await trx
      .updateTable('shelf_entries')
      .set({ ...changes, updated_at: sql`now()` })
      .where('id', '=', entryId)
      .execute();
    return getEntry(trx, familyId, entryId);
  });
}

async function editReads(...[db, familyId, entryId, edit]: Parameters<typeof editEntry>) {
  if (!isUuid(entryId)) return undefined;
  await recordLegacyReads(db, familyId, [entryId]);
  return editEntry(db, familyId, entryId, edit);
}

/** Sets the rating (1 to 5), or clears it with null. The caller validates the range. */
export const rateEntry = (db: Db, familyId: string, entryId: string, rating: number | null) =>
  editEntry(db, familyId, entryId, async () => ({ rating }));

/** Sets the review, or clears it with null. */
export const reviewEntry = (db: Db, familyId: string, entryId: string, review: string | null) =>
  editEntry(db, familyId, entryId, async () => ({ review }));

/**
 * Moves the entry to "read", adding a read finished on the date given, else today
 * in the family's zone. On a book already on Read it adds none: a given date
 * replaces the latest read's. A rating, if given, is set; otherwise the existing
 * one stays. Throws DateInFutureError for a later date than the family's today.
 * Dates before the book was added are fine: logging a book read last year is normal.
 */
export async function finishEntry(
  db: Db,
  familyId: string,
  entryId: string,
  options: { dateRead?: string | undefined; rating?: number | undefined } = {},
) {
  const readId = randomUUID();
  return editReads(db, familyId, entryId, async (trx, state) => {
    if (options.dateRead !== undefined) await refuseFutureDate(trx, options.dateRead, state.timezone);
    refuseStartAfterFinish({ dateRead: options.dateRead }, state);

    if (state.shelf !== 'read') {
      const finish = options.dateRead === undefined ? 'today' : { dateRead: options.dateRead };
      await addFinishedRead(trx, { id: entryId, ...state }, readId, finish);
    } else if (options.dateRead !== undefined || state.dateRead === null) {
      const latest = await findLatestRead(trx, entryId);
      await changeRead(trx, latest!.id, { dateRead: options.dateRead ?? (await todayIn(trx, state.timezone)) });
      await followReads(trx, entryId, 'read');
    }

    return { shelf: 'read', ...(options.rating !== undefined && { rating: options.rating }) };
  });
}

export class NotOnReadShelfError extends Error {
  constructor() {
    super('Only a book on the Read shelf has a finish date');
    this.name = 'NotOnReadShelfError';
  }
}

export class NotStartedError extends Error {
  constructor() {
    super('A book on Want to read has no start date');
    this.name = 'NotStartedError';
  }
}

async function refuseFutureDates(trx: Db, { dateStarted, dateRead }: ReadingDates, timezone: string | null) {
  if (dateStarted) await refuseFutureDate(trx, dateStarted, timezone, 'started');
  if (dateRead) await refuseFutureDate(trx, dateRead, timezone);
}

export const setReadingDates = (db: Db, familyId: string, entryId: string, dates: ReadingDates) =>
  editReads(db, familyId, entryId, async (trx, state) => {
    const { dateStarted, dateRead } = dates;
    if (dateRead !== undefined && state.shelf !== 'read') throw new NotOnReadShelfError();
    if (dateStarted !== undefined && state.shelf === 'to-read') throw new NotStartedError();

    await refuseFutureDates(trx, dates, state.timezone);
    // Only the Read shelf shows the finish date, so elsewhere a refusal over it could not be acted on.
    const shownFinish = state.shelf === 'read' ? state.dateRead : null;
    refuseStartAfterFinish(dates, { dateStarted: state.dateStarted, dateRead: shownFinish });
    if (state.shelf !== 'read') return dateColumns(dates);

    const latest = await findLatestRead(trx, entryId);
    await changeRead(trx, latest!.id, dates);
    await followReads(trx, entryId, 'read');
    return {};
  });

export const setDateRead = (db: Db, familyId: string, entryId: string, dateRead: string | null) =>
  setReadingDates(db, familyId, entryId, { dateRead });

export class NotFinishedError extends Error {
  constructor() {
    super('Only a finished book can be read again');
    this.name = 'NotFinishedError';
  }
}

export class NotReadingAgainError extends Error {
  constructor() {
    super('This book is not being read again');
    this.name = 'NotReadingAgainError';
  }
}

export const readAgain = (db: Db, familyId: string, entryId: string) =>
  editReads(db, familyId, entryId, async (trx, state) => {
    if (state.shelf !== 'read') throw new NotFinishedError();
    await requireRoomForRead(trx, entryId);
    const fromStart =
      state.currentPercent === null
        ? { current_page: 0, current_percent: null }
        : { current_page: null, current_percent: 0 };
    return { shelf: 'currently-reading', ...startColumns(localToday(state.timezone)), ...fromStart };
  });

export const stopReadingAgain = (db: Db, familyId: string, entryId: string) =>
  editReads(db, familyId, entryId, async (trx, state) => {
    if (state.shelf !== 'currently-reading' || !(await findLatestRead(trx, entryId))) throw new NotReadingAgainError();
    await followReads(trx, entryId, 'read');
    return { shelf: 'read' };
  });

export async function addRead(db: Db, familyId: string, entryId: string, dates: ReadingDates) {
  const readId = randomUUID();
  return editReads(db, familyId, entryId, async (trx, state) => {
    const read = { id: readId, dateStarted: dates.dateStarted ?? null, dateRead: dates.dateRead ?? null };
    await refuseFutureDates(trx, read, state.timezone);
    refuseStartAfterFinish(read, read);
    await requireRoomForRead(trx, entryId);
    await insertRead(trx, entryId, read);
    await followReads(trx, entryId, state.shelf);
    return {};
  });
}

export async function updateRead(db: Db, familyId: string, readId: string, dates: ReadingDates) {
  if (!isUuid(readId)) return undefined;
  const entryId = await entryIdOfRead(db, familyId, readId);
  return editReads(db, familyId, entryId, async (trx, state) => {
    const read = await findRead(trx, entryId, readId);
    if (!read) return undefined;
    await refuseFutureDates(trx, dates, state.timezone);
    refuseStartAfterFinish(dates, read);
    await changeRead(trx, readId, dates);
    await followReads(trx, entryId, state.shelf);
    return {};
  });
}

export async function removeRead(db: Db, familyId: string, readId: string, seenDates?: ReadDates) {
  if (!isUuid(readId)) return undefined;
  const entryId = await entryIdOfRead(db, familyId, readId);
  return editReads(db, familyId, entryId, async (trx, state) => {
    const read = await findRead(trx, entryId, readId);
    if (!read) return undefined;
    if (seenDates && !sameDates(seenDates, read)) {
      throw new ReadConflictError('This read has changed since you opened the page, so it was not removed');
    }
    await deleteRead(trx, readId);
    const left = await followReads(trx, entryId, state.shelf);
    if (state.shelf !== 'read' || left > 0) return {};
    // Only a page from before `seenDates` can have meant to move the book.
    if (seenDates) {
      throw new ReadConflictError('This is now the only time this book has been read, so it was not removed');
    }
    return { shelf: 'to-read' };
  });
}

export type MoveState = Pick<
  ShelfEntry,
  'shelf' | 'dateStarted' | 'dateRead' | 'currentPage' | 'currentPercent' | 'reads'
>;

export class UndoRejectedError extends Error {
  constructor() {
    super('That is not a move that can be undone');
    this.name = 'UndoRejectedError';
  }
}

// One message for every conflict, so a read id in use elsewhere does not show.
const undoConflict = () =>
  new ReadConflictError('This book has changed since it was moved, so the move was not undone');

const readsMissingFrom = (reads: Read[], others: Read[]) =>
  reads.filter(({ id }) => !others.some((other) => other.id === id));

const isSameState = (one: MoveState, other: MoveState) =>
  one.shelf === other.shelf &&
  sameDates(one, other) &&
  one.currentPage === other.currentPage &&
  one.currentPercent === other.currentPercent &&
  one.reads.length === other.reads.length &&
  one.reads.every((read) => other.reads.some((same) => same.id === read.id && sameDates(same, read)));

function refuseWhatNoMoveDoes(before: MoveState, after: MoveState): void {
  const changedReads =
    readsMissingFrom(before.reads, after.reads).length + readsMissingFrom(after.reads, before.reads).length;
  const editsARead = before.reads.some((read) =>
    after.reads.some((same) => same.id === read.id && !sameDates(same, read)),
  );
  const repeatsARead = new Set(before.reads.map(({ id }) => id)).size < before.reads.length;
  const readWithoutAReading = before.shelf === 'read' && before.reads.length === 0;
  const malformedId = before.reads.some(({ id }) => !isUuid(id));
  const pageAndPercent = before.currentPage !== null && before.currentPercent !== null;
  const impossibleState = repeatsARead || readWithoutAReading || malformedId || pageAndPercent;
  if (before.shelf === after.shelf || changedReads > 1 || editsARead || impossibleState) {
    throw new UndoRejectedError();
  }
}

async function restoreRead(trx: Db, entryId: string, read: Read, timezone: string | null): Promise<void> {
  await refuseFutureDates(trx, read, timezone);
  refuseStartAfterFinish(read, read);
  await requireRoomForRead(trx, entryId);
  // Another entry's id is kept for its legacy read, which has no row to collide with yet.
  const otherEntry = await trx
    .selectFrom('shelf_entries')
    .select('id')
    .where('id', '=', read.id)
    .where('id', '!=', entryId)
    .executeTakeFirst();
  if (otherEntry) throw undoConflict();
  await insertRead(trx, entryId, read);
}

// `before` comes from the client, so the counts and, on Read, the dates are worked out from the reads.
export async function undoMove(db: Db, familyId: string, entryId: string, before: MoveState, after: MoveState) {
  refuseWhatNoMoveDoes(before, after);
  try {
    return await editReads(db, familyId, entryId, async (trx, state) => {
      const reads = await findReads(trx, entryId);
      // As `withReads` shows it: with no read, a stored finish date is a leftover.
      const current = { ...state, dateRead: reads.length === 0 ? null : state.dateRead, reads };
      if (!isSameState(current, after)) throw undoConflict();

      for (const read of readsMissingFrom(after.reads, before.reads)) await deleteRead(trx, read.id);
      for (const read of readsMissingFrom(before.reads, after.reads)) {
        await restoreRead(trx, entryId, read, state.timezone);
      }

      const { shelf, dateStarted, currentPage, currentPercent } = before;
      if (shelf !== 'read' && dateStarted !== state.dateStarted) {
        await refuseFutureDates(trx, { dateStarted }, state.timezone);
      }
      if (currentPage !== null && currentPage !== state.currentPage) refusePagePastEnd(currentPage, state.bookPages);

      await followReads(trx, entryId, shelf);

      return {
        shelf,
        current_page: currentPage,
        current_percent: currentPercent,
        ...dateColumns({ dateStarted: shelf === 'read' ? undefined : dateStarted }),
      };
    });
  } catch (error) {
    // 23505: the id of the read to restore is in use.
    if ((error as { code?: unknown }).code === '23505') throw undoConflict();
    throw error;
  }
}

export { MAX_PAGE };

export type ProgressSource = 'web';

/** Where the reader says they are: on a page, that they read some pages, or a percentage in. Exactly one. */
export type ProgressInput = ({ page: number } | { pagesRead: number } | { percent: number }) & {
  source: ProgressSource;
};

/** The entry's state makes this update impossible (a finished book, or past the last page). */
export class ProgressRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProgressRejectedError';
  }
}

function refusePagePastEnd(page: number, bookPages: number | null): void {
  if (page <= Math.min(bookPages ?? MAX_PAGE, MAX_PAGE)) return;
  throw new ProgressRejectedError(
    bookPages === null ? 'That is past the last page this app can log' : `This book has ${bookPages} pages`,
  );
}

function progressAfter(input: ProgressInput, state: EntryState) {
  if ('percent' in input) return { page: null, percent: input.percent, pagesRead: null };

  const afterPercent = state.currentPercent !== null;
  if ('pagesRead' in input && afterPercent) {
    throw new ProgressRejectedError('The last save was a percentage, so say which page you are on');
  }
  const before = state.currentPage ?? 0;
  const page = 'page' in input ? input.page : before + input.pagesRead;
  refusePagePastEnd(page, state.bookPages);
  const forward = 'pagesRead' in input ? input.pagesRead : Math.max(0, page - before);
  return { page, percent: null, pagesRead: afterPercent ? null : forward };
}

/**
 * Records reading progress: appends to the progress log and moves the entry's
 * current page or percentage, clearing the other. Logging on a to-read book
 * starts it (moves it to currently-reading, stamping the start date once). A
 * finished book refuses: reading it again starts with `readAgain`, and "I read
 * 20 pages" about a finished book is more likely a mistake.
 *
 * With `page`, the logged `pages_read` is how far that moved forward (zero when
 * it moved back, a correction). With `pagesRead`, the new page is the current
 * one plus that. The caller validates the numbers' ranges.
 */
export async function logProgress(db: Db, familyId: string, entryId: string, input: ProgressInput) {
  // Made once, outside the transaction: a retried attempt must reuse the id.
  const eventId = randomUUID();
  return editEntry(db, familyId, entryId, async (trx, state) => {
    if (state.shelf === 'read') throw new ProgressRejectedError('This book is already finished');
    const { page, percent, pagesRead } = progressAfter(input, state);

    await trx
      .insertInto('progress_events')
      .values({ id: eventId, shelf_entry_id: entryId, page, percent, pages_read: pagesRead, source: input.source })
      .execute();
    return {
      current_page: page,
      current_percent: percent,
      shelf: 'currently-reading',
      ...startedUnlessSet(localToday(state.timezone)),
    };
  });
}

export interface ProgressDay {
  /** `YYYY-MM-DD` in the family's zone. */
  day: string;
  page: number | null;
  percent: number | null;
}

export const PROGRESS_DAYS = 10;

export async function listProgressDays(db: Db, familyId: string, entryId: string): Promise<ProgressDay[]> {
  if (!isUuid(entryId)) return [];
  const day = sql<string>`(pe.at at time zone coalesce(f.timezone, ${DEFAULT_TIMEZONE}))::date`;
  const saves = db
    .selectFrom('progress_events as pe')
    .innerJoin('shelf_entries as e', 'e.id', 'pe.shelf_entry_id')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .innerJoin('families as f', 'f.id', 'p.family_id')
    .select([
      day.as('day'),
      'pe.page',
      'pe.percent',
      sql<string>`row_number() over (partition by ${day} order by pe.at desc)`.as('place_in_day'),
    ])
    .where('e.id', '=', entryId)
    .where('p.family_id', '=', familyId)
    .where('e.removed_at', 'is', null)
    .where('e.shelf', '=', 'currently-reading')
    .where((eb) => eb.or([eb('pe.page', 'is not', null), eb('pe.percent', 'is not', null)]))
    // An event does not say which read it belongs to, so the dates have to.
    .where(
      sql<boolean>`${day} >= coalesce(
        e.date_started,
        (select max(r.date_read) + 1 from reads as r where r.shelf_entry_id = e.id),
        ${day}
      )`,
    );
  // Not `distinct on`, which DSQL does not list as supported.
  return db
    .selectFrom(saves.as('saves'))
    .select(['day', 'page', 'percent'])
    .where('place_in_day', '=', '1')
    .orderBy('day', 'desc')
    .limit(PROGRESS_DAYS)
    .execute();
}

/** Child rows deleted per transaction; DSQL caps a transaction at 3,000 rows. */
export const CHILD_DELETE_BATCH = 1000;

// The database's clock, which also stamps `removed_at`.
const undoCutoff = sql<Date>`now() - interval '1 day'`;

export const EXPIRED_REMOVALS_BATCH = 100;

/** Returns false when the entry is not on a shelf of this family. */
export async function removeEntry(db: Db, familyId: string, entryId: string): Promise<boolean> {
  if (!isUuid(entryId)) return false;
  const { numUpdatedRows } = await withTransaction(db, (trx) =>
    trx
      .updateTable('shelf_entries')
      // Not `updated_at`, so that an undo leaves the order of the shelves as it was.
      .set({ removed_at: sql<Date>`now()` })
      .where('id', '=', entryId)
      .where('removed_at', 'is', null)
      .where('profile_id', 'in', trx.selectFrom('profiles').select('id').where('family_id', '=', familyId))
      .executeTakeFirst(),
  );
  if (numUpdatedRows === 0n) return false;

  try {
    await deleteExpiredRemovals(db, familyId);
  } catch (error) {
    // The book is already removed, and the next removal tries these again.
    writeLog('error', 'removal_cleanup_failed', { error: errorFields(error) });
  }
  return true;
}

export class UndoRemovalRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UndoRemovalRejectedError';
  }
}

const gone = () => new UndoRemovalRejectedError('This book can no longer be put back');

export async function undoRemoval(
  db: Db,
  familyId: string,
  profileId: string,
  bookId: string,
  entryId: string,
): Promise<ShelfEntry> {
  if (![profileId, bookId, entryId].every(isUuid)) throw gone();
  return withTransaction(db, async (trx) => {
    const found = await findEntryOfBook(trx, familyId, profileId, bookId);
    if (!found) throw gone();
    // The database spells ids in lower case.
    if (found.id !== entryId.toLowerCase()) {
      if (found.removed_at) throw gone();
      throw new UndoRemovalRejectedError('This book is on the shelf again, so there was nothing to put back');
    }
    if (found.removed_at) {
      const { numUpdatedRows } = await trx
        .updateTable('shelf_entries')
        .set({ removed_at: null })
        .where('id', '=', found.id)
        .where('removed_at', '>', undoCutoff)
        .executeTakeFirst();
      if (numUpdatedRows === 0n) throw gone();
    }
    return getEntry(trx, familyId, found.id);
  });
}

// Sealed first, or an undo between the child deletes would bring a book back without them.
async function deleteRemovedEntries(
  db: Db,
  familyId: string,
  entryIds: string[],
  { onlyExpired }: { onlyExpired: boolean },
): Promise<void> {
  const sealed = await withTransaction(db, (trx) =>
    trx
      .updateTable('shelf_entries')
      .set({ removed_at: '1970-01-01T00:00:00Z' })
      .where('id', 'in', entryIds)
      .where('removed_at', 'is not', null)
      // Checked again, as one can have been put back and removed anew.
      .$if(onlyExpired, (query) => query.where('removed_at', '<=', undoCutoff))
      .returning('id')
      .execute(),
  );
  if (sealed.length > 0)
    await deleteEntries(
      db,
      familyId,
      sealed.map((entry) => entry.id),
    );
}

async function deleteExpiredRemovals(db: Db, familyId: string): Promise<void> {
  const expired = await db
    .selectFrom('shelf_entries as e')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select('e.id')
    .where('p.family_id', '=', familyId)
    .where('e.removed_at', '<=', undoCutoff)
    .limit(EXPIRED_REMOVALS_BATCH)
    .execute();
  if (expired.length === 0) return;
  await deleteRemovedEntries(
    db,
    familyId,
    expired.map((entry) => entry.id),
    { onlyExpired: true },
  );
}

async function deleteInBatches(db: Db, table: 'progress_events' | 'reads', entryIds: string[]): Promise<void> {
  for (;;) {
    const deleted = await withTransaction(db, async (trx) => {
      const batch = await trx
        .selectFrom(table)
        .select('id')
        .where('shelf_entry_id', 'in', entryIds)
        .limit(CHILD_DELETE_BATCH)
        .execute();
      if (batch.length === 0) return 0;
      await trx
        .deleteFrom(table)
        .where(
          'id',
          'in',
          batch.map((row) => row.id),
        )
        .execute();
      return batch.length;
    });
    if (deleted < CHILD_DELETE_BATCH) return;
  }
}

/**
 * Deletes entries, after their reads and progress logs: those are unbounded and have
 * no cascade (see PLAN.md), so they go in batches, each its own transaction, and the
 * entries go last, so an interrupted delete can be run again. A concurrent write to an
 * entry conflicts with its deletion, so nothing is left behind for a missing entry. The
 * caller has already checked the entries are in the family, and passes a bounded list:
 * the final transaction deletes all of them at once, under DSQL's row cap.
 */
async function deleteEntries(db: Db, familyId: string, entryIds: string[]): Promise<void> {
  // So that the migration cannot copy a read for an entry that is going.
  await recordLegacyReads(db, familyId, entryIds);
  await deleteInBatches(db, 'progress_events', entryIds);
  await deleteInBatches(db, 'reads', entryIds);

  await withTransaction(db, async (trx) => {
    // Anything written since the last batch (a handful at most).
    await trx.deleteFrom('progress_events').where('shelf_entry_id', 'in', entryIds).execute();
    await trx.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
    await trx.deleteFrom('shelf_entries').where('id', 'in', entryIds).execute();
  });
}

/** Entries deleted per round when a whole profile goes. */
export const PROFILE_DELETE_BATCH = 500;

/** Deletes every entry a profile has, with their reads and logs, a batch of entries at a time. */
export async function deleteProfileEntries(db: Db, familyId: string, profileId: string): Promise<void> {
  for (;;) {
    const batch = await db
      .selectFrom('shelf_entries')
      .select('id')
      .where('profile_id', '=', profileId)
      .limit(PROFILE_DELETE_BATCH)
      .execute();
    if (batch.length === 0) return;
    await deleteEntries(
      db,
      familyId,
      batch.map((e) => e.id),
    );
  }
}

/** One book by our id, or undefined for an unknown or malformed id. */
export async function getBook(db: Db, bookId: string): Promise<StoredBook | undefined> {
  if (!isUuid(bookId)) return undefined;
  const row = await db.selectFrom('books').selectAll().where('id', '=', bookId).executeTakeFirst();
  return row && toBook(row);
}

export interface CurrentRead {
  profileId: string;
  book: StoredBook;
}

export async function listCurrentReads(db: Db, familyId: string): Promise<CurrentRead[]> {
  const rows = await db
    .selectFrom('shelf_entries as e')
    .innerJoin('books as b', 'b.id', 'e.book_id')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select('e.profile_id')
    .selectAll('b')
    .where('p.family_id', '=', familyId)
    .where('e.removed_at', 'is', null)
    .where('e.shelf', '=', 'currently-reading')
    .orderBy('e.updated_at', 'desc')
    .orderBy('e.id')
    .execute();
  return rows.map((row) => ({ profileId: row.profile_id, book: toBook(row) }));
}

/** The profiles' entries, newest first, optionally one shelf. None for a profile outside this family. */
export async function listShelves(
  db: Db,
  familyId: string,
  profileIds: readonly string[],
  shelf?: Shelf,
): Promise<ShelfEntry[]> {
  const ids = profileIds.filter(isUuid);
  if (ids.length === 0) return [];
  let query = entries(db).where('e.profile_id', 'in', ids).where('p.family_id', '=', familyId);
  if (shelf) query = query.where('e.shelf', '=', shelf);
  return withReads(db, familyId, await query.orderBy('e.updated_at', 'desc').orderBy('e.id').execute());
}

export const listShelf = (db: Db, familyId: string, profileId: string, shelf?: Shelf) =>
  listShelves(db, familyId, [profileId], shelf);

export async function countShelf(db: Db, familyId: string, profileId: string): Promise<number> {
  if (!isUuid(profileId)) return 0;
  const { count } = await db
    .selectFrom('shelf_entries as e')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select((eb) => eb.fn.countAll().as('count'))
    .where('e.profile_id', '=', profileId)
    .where('p.family_id', '=', familyId)
    .where('e.removed_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(count);
}

export interface ShelfPart {
  entries: ShelfEntry[];
  next: string | null;
}

/** In book id order, because no edit changes it. */
export async function listShelfPart(
  db: Db,
  familyId: string,
  profileId: string,
  { size, after }: { size: number; after: string | null },
): Promise<ShelfPart> {
  if (!isUuid(profileId)) return { entries: [], next: null };
  let query = entries(db).where('e.profile_id', '=', profileId).where('p.family_id', '=', familyId);
  if (after) query = query.where('e.book_id', '>', after);
  const rows = await query.orderBy('e.book_id').limit(size).execute();
  return { entries: await withReads(db, familyId, rows), next: rows.length < size ? null : rows.at(-1)!.book_id };
}

export async function listEntriesOfBook(
  db: Db,
  familyId: string,
  profileIds: readonly string[],
  bookId: string,
): Promise<ShelfEntry[]> {
  const ids = profileIds.filter(isUuid);
  if (ids.length === 0 || !isUuid(bookId)) return [];
  const query = entries(db)
    .where('e.profile_id', 'in', ids)
    .where('p.family_id', '=', familyId)
    .where('e.book_id', '=', bookId);
  return withReads(db, familyId, await query.execute());
}
