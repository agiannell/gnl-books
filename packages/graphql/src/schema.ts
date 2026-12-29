import {
  addManualBook,
  editManualBook,
  AlreadyBootstrappedError,
  attemptParentUnlock,
  bootstrapFamily,
  BookSourceError,
  writeLog,
  cacheHardcoverBook,
  compactIsbn,
  ISBN10_PATTERN,
  ISBN13_PATTERN,
  createProfile,
  deleteProfile,
  approveJoinRequest,
  countJoinRequests,
  denyJoinRequest,
  findJoinRequestExpiry,
  getBook,
  getFamily,
  getFamilyTimezone,
  getFamilyToday,
  InvalidTimezoneError,
  listJoinRequests,
  requestToJoin,
  TooManyFamiliesError,
  TooManyJoinRequestsError,
  wasJoinRequestDenied,
  type JoinRequest,
  setFamilyTimezone,
  getProfile,
  editProfile,
  LastProfileError,
  listProfiles,
  listAccounts,
  removeAccount,
  RemoveSelfError,
  NotInFamilyError,
  type FamilyAccount,
  removeGoal,
  renameProfile,
  updateProfileLook,
  addRead,
  addToShelf,
  DateInFutureError,
  finishEntry,
  NotFinishedError,
  NotReadingAgainError,
  readAgain,
  removeRead,
  stopReadingAgain,
  TooManyReadsError,
  ReadConflictError,
  undoMove,
  UndoRejectedError,
  undoRemoval,
  UndoRemovalRejectedError,
  updateRead,
  isUuid,
  type MoveState,
  type Read,
  listCurrentReads,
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
  setGoal,
  TooManyProfilesError,
  type BookSearchResult,
  type BookSourceErrorCode,
  type CurrentRead,
  type Family,
  type Finish,
  type Profile,
  type ProgressDay,
  type ProgressSource,
  type ReadingGoal,
  type Shelf,
  type ShelfEntry,
  type StoredBook,
} from '@gnl-books/core';
import {
  MAX_AUTHOR_CHARACTERS,
  MAX_AUTHORS,
  MAX_DESCRIPTION_CHARACTERS,
  MAX_EMAIL_CHARACTERS,
  MAX_EMOJI_CHARACTERS,
  MAX_GOAL_TARGET,
  MAX_GOAL_YEAR,
  MAX_NAME_CHARACTERS,
  MAX_PAGE,
  MAX_PERCENT,
  MAX_PIN_DIGITS,
  MAX_PUBLISHER_CHARACTERS,
  MAX_RATING,
  MAX_READS,
  MAX_RELEASE_YEAR,
  MAX_REVIEW_CHARACTERS,
  MAX_SEARCH_CHARACTERS,
  MAX_SUBTITLE_CHARACTERS,
  MAX_TITLE_CHARACTERS,
  MIN_DATE_YEAR,
  MIN_GOAL_YEAR,
  MIN_PIN_DIGITS,
  MIN_RATING,
  MIN_RELEASE_YEAR,
  PIN_PATTERN,
} from '@gnl-books/limits';
import SchemaBuilder from '@pothos/core';
import ComplexityPlugin from '@pothos/plugin-complexity';
import ScopeAuthPlugin from '@pothos/plugin-scope-auth';
import { GraphQLError } from 'graphql';
import { loadEntry, loadGoal, loadShelf } from './batches';
import type { Context } from './context';

// All API logic lives here. `lambda.ts` and `dev.ts` only wire it up.

// What one request may ask for. Sign-up is open, so these keep a single request from fanning out into
// many Hardcover calls or PIN checks. The web app's own requests stay under half of each
// (test/limits.test.ts), and EXPENSIVE fields cost enough that only two fit.
export const QUERY_LIMITS = { complexity: 500, depth: 10, breadth: 100 };
const EXPENSIVE = 200;

const builder = new SchemaBuilder<{
  Context: Context;
  AuthScopes: { inFamily: boolean; noFamily: boolean; isParent: boolean };
  // The type-level half of the two options below; Pothos needs both.
  DefaultFieldNullability: false;
  DefaultInputFieldRequiredness: true;
}>({
  plugins: [ComplexityPlugin, ScopeAuthPlugin],
  complexity: {
    limit: QUERY_LIMITS,
    complexityError: () =>
      new GraphQLError('This request asks for too much at once', { extensions: { code: 'QUERY_TOO_COMPLEX' } }),
  },
  // Pothos fields are nullable by default; PLAN.md's schema is non-null, so
  // nullability is something a field opts into (`nullable: true`).
  defaultFieldNullability: false,
  defaultInputFieldRequiredness: true,
  scopeAuth: {
    authScopes: async (context) => ({
      inFamily: context.familyId !== null,
      noFamily: context.familyId === null,
      isParent: context.isParent,
    }),
    // Without this a refused field is reported as INTERNAL_SERVER_ERROR, which
    // a client cannot tell apart from the server breaking.
    unauthorizedError: () =>
      new GraphQLError('Not authorized', { extensions: { code: 'FORBIDDEN' } }),
  },
});

const AccountRef = builder.objectRef<{ cognitoSub: string; familyId: string | null }>('Account');
AccountRef.implement({
  fields: (t) => ({
    // Null means the caller signed in but has not created a family yet.
    familyId: t.exposeID('familyId', { nullable: true }),
  }),
});

// Goodreads' shelf names contain hyphens, which a GraphQL enum name cannot, so
// the names are spelled out and the stored values stay Goodreads' own.
const ShelfEnum = builder.enumType('Shelf', {
  values: {
    TO_READ: { value: 'to-read' },
    CURRENTLY_READING: { value: 'currently-reading' },
    READ: { value: 'read' },
  } satisfies Record<string, { value: Shelf }>,
});
const ShelfEntryRef = builder.objectRef<ShelfEntry>('ShelfEntry');

// Which client logged it, for the progress log.
const ProgressSourceEnum = builder.enumType('ProgressSource', {
  values: {
    WEB: { value: 'web' },
    ALEXA: { value: 'alexa' },
    WIDGET: { value: 'widget' },
  } satisfies Record<string, { value: ProgressSource }>,
});

const ReadingGoalRef = builder.objectRef<ReadingGoal>('ReadingGoal');
ReadingGoalRef.implement({
  fields: (t) => ({
    profileId: t.exposeID('profileId'),
    year: t.exposeInt('year'),
    target: t.exposeInt('target'),
    // Books finished that year, for the goal ring.
    booksRead: t.exposeInt('booksRead'),
  }),
});

const ProfileRef = builder.objectRef<Profile>('Profile');
ProfileRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    emoji: t.string({ nullable: true, resolve: (profile) => profile.emoji }),
    color: t.string({ nullable: true, resolve: (profile) => profile.color }),
    isParent: t.exposeBoolean('isParent'),
    // The reading goal for a year (default: this year in the family's zone), or null if none is set.
    goal: t.field({
      type: ReadingGoalRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { year: t.arg.int({ required: false }) },
      resolve: (profile, args, ctx) => {
        if (args.year != null) requireGoalYear(args.year);
        return loadGoal(ctx, args.year ?? undefined, profile.id);
      },
    }),
    // Scoped to the caller's family, so a profile object can never be used to read another family's shelf.
    shelf: t.field({
      type: [ShelfEntryRef],
      authScopes: { inFamily: true },
      args: { shelf: t.arg({ type: ShelfEnum, required: false }) },
      resolve: (profile, args, ctx) => loadShelf(ctx, args.shelf ?? undefined, profile.id),
    }),
    entry: t.field({
      type: ShelfEntryRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { bookId: t.arg.id() },
      resolve: (profile, args, ctx) => loadEntry(ctx, String(args.bookId), profile.id),
    }),
  }),
});

// Someone with no family who asked to join this one. Only a parent sees these.
const JoinRequestRef = builder.objectRef<JoinRequest>('JoinRequest');
JoinRequestRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    // Their verified email, so the parent knows who is asking.
    email: t.exposeString('email'),
    requestedAt: t.string({ resolve: (request) => request.requestedAt.toISOString() }),
    expiresAt: t.string({ resolve: (request) => request.expiresAt.toISOString() }),
  }),
});

const AdultRef = builder.objectRef<FamilyAccount>('Adult');
AdultRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    email: t.string({ nullable: true, resolve: (account) => account.email }),
    isYou: t.boolean({ resolve: (account) => account.isCaller }),
  }),
});

// Not a ShelfEntry: the rest of the family must not see a reader's rating, review, page or dates.
const CurrentReadRef = builder.objectRef<CurrentRead>('CurrentRead');
CurrentReadRef.implement({
  fields: (t) => ({
    profileId: t.exposeID('profileId'),
    book: t.field({ type: BookRef, resolve: (read) => read.book }),
  }),
});

const FamilyRef = builder.objectRef<Family>('Family');
FamilyRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    // Open requests to join the caller's own family, oldest first. Parent-only: approving one
    // gives a stranger the kids' reading data, so it is behind the PIN like other sensitive actions.
    joinRequests: t.field({
      type: [JoinRequestRef],
      authScopes: { isParent: true },
      resolve: (_family, _args, ctx) => listJoinRequests(ctx.db, ctx.familyId!),
    }),
    // Not behind the PIN, because "Who's reading?" shows it.
    joinRequestCount: t.int({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => countJoinRequests(ctx.db, ctx.familyId!),
    }),
    // The zone its dates are kept in (an IANA name). Like `profiles`, always the caller's own family.
    timezone: t.string({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => getFamilyTimezone(ctx.db, ctx.familyId!),
    }),
    today: t.string({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => getFamilyToday(ctx.db, ctx.familyId!),
    }),
    // The caller's own family, from the context, whatever family object this hangs off.
    profiles: t.field({
      type: [ProfileRef],
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => listProfiles(ctx.db, ctx.familyId!),
    }),
    currentReads: t.field({
      type: [CurrentReadRef],
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => listCurrentReads(ctx.db, ctx.familyId!),
    }),
    adults: t.field({
      type: [AdultRef],
      authScopes: { isParent: true },
      resolve: (_family, _args, ctx) => listAccounts(ctx.db, ctx.familyId!, ctx.cognitoSub),
    }),
  }),
});

// A search hit or an imported book. `id` is ours and is null until the book has
// been imported into the library; `sourceId` is the catalog's own.
type BookShape = (BookSearchResult & { id: string | null }) | StoredBook;
const BookRef = builder.objectRef<BookShape>('Book');
BookRef.implement({
  fields: (t) => ({
    id: t.id({ nullable: true, resolve: (book) => book.id }),
    // Null for a book entered by hand, which has no catalog id.
    sourceId: t.string({ nullable: true, resolve: (book) => book.sourceId ?? null }),
    title: t.exposeString('title'),
    subtitle: t.string({ nullable: true, resolve: (book) => book.subtitle ?? null }),
    authors: t.stringList({ resolve: (book) => book.authors }),
    isbn13: t.string({ nullable: true, resolve: (book) => book.isbn13 ?? null }),
    isbn10: t.string({ nullable: true, resolve: (book) => book.isbn10 ?? null }),
    pages: t.int({ nullable: true, resolve: (book) => book.pages ?? null }),
    releaseYear: t.int({ nullable: true, resolve: (book) => book.releaseYear ?? null }),
    coverUrl: t.string({ nullable: true, resolve: (book) => book.coverUrl ?? null }),
    seriesName: t.string({ nullable: true, resolve: (book) => book.seriesName ?? null }),
    seriesPosition: t.float({ nullable: true, resolve: (book) => book.seriesPosition ?? null }),
    description: t.string({ nullable: true, resolve: (book) => book.description ?? null }),
    publisher: t.string({ nullable: true, resolve: (book) => book.publisher ?? null }),
    binding: t.string({ nullable: true, resolve: (book) => book.binding ?? null }),
  }),
});

const ReadRef = builder.objectRef<Read>('Read');
ReadRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    dateStarted: t.string({ nullable: true, resolve: (read) => read.dateStarted }),
    dateRead: t.string({ nullable: true, resolve: (read) => read.dateRead }),
  }),
});

const SeenReadInput = builder.inputType('SeenReadInput', {
  fields: (t) => ({
    id: t.id(),
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
  }),
});

const SeenDatesInput = builder.inputType('SeenDatesInput', {
  fields: (t) => ({
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
  }),
});

const MoveStateInput = builder.inputType('MoveStateInput', {
  fields: (t) => ({
    shelf: t.field({ type: ShelfEnum }),
    dateStarted: t.string({ required: false }),
    dateRead: t.string({ required: false }),
    currentPage: t.int({ required: false }),
    currentPercent: t.int({ required: false }),
    reads: t.field({ type: [SeenReadInput] }),
  }),
});

const conflict = (error: Error) => new GraphQLError(error.message, { extensions: { code: 'CONFLICT' } });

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

const BOOK_SOURCE_FAILURES: Record<BookSourceErrorCode, { code: string; message: string }> = {
  unauthorized: {
    code: 'BOOK_SOURCE_UNAUTHORIZED',
    message: 'Book search is not working: the Hardcover token needs to be renewed',
  },
  rate_limited: { code: 'BOOK_SOURCE_RATE_LIMITED', message: 'Book search is busy. Try again in a moment' },
  timeout: { code: 'BOOK_SOURCE_TIMEOUT', message: 'Book search took too long. Try again' },
  unavailable: { code: 'BOOK_SOURCE_UNAVAILABLE', message: 'Book search is unavailable right now' },
};

/**
 * Runs a catalog call and turns its failure into a coded error the UI can act
 * on. The catalog's own message goes to the logs, not to the caller.
 */
async function viaCatalog<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof BookSourceError)) throw error;
    writeLog('error', 'catalog_failed', { error: { code: error.code } });
    const { code, message } = BOOK_SOURCE_FAILURES[error.code];
    throw new GraphQLError(message, { extensions: { code, retryAfterSeconds: error.retryAfterSeconds } });
  }
}

builder.queryType({
  fields: (t) => ({
    // Searches the catalog. Nothing is written: a hit becomes a library book only
    // through importBook.
    searchBooks: t.field({
      type: [BookRef],
      authScopes: { inFamily: true },
      complexity: { field: EXPENSIVE, multiplier: 1 },
      args: { query: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        const query = args.query.trim();
        if (!query || query.length > MAX_SEARCH_CHARACTERS) {
          throw badInput(`Search must be 1 to ${MAX_SEARCH_CHARACTERS} characters`);
        }
        const hits = await viaCatalog(() => ctx.books.search(query));
        return hits.map((hit) => ({ ...hit, id: null }));
      },
    }),

    // Its own root field: asked for under `shelf`, it would cost a database query for every book.
    readingProgress: t.field({
      type: [ProgressDayRef],
      authScopes: { inFamily: true },
      args: { shelfEntryId: t.arg.id() },
      resolve: (_root, args, ctx) => listProgressDays(ctx.db, ctx.familyId!, String(args.shelfEntryId)),
    }),

    // A library book by our id. Null for an unknown or malformed id. Books are
    // shared across families (they are catalog data), so any signed-in member can
    // look one up; the id is random, so it cannot be guessed.
    book: t.field({
      type: BookRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { id: t.arg.id() },
      resolve: async (_root, args, ctx) => (await getBook(ctx.db, String(args.id))) ?? null,
    }),

    me: t.field({
      type: AccountRef,
      resolve: (_root, _args, ctx) => ({ cognitoSub: ctx.cognitoSub, familyId: ctx.familyId }),
    }),
    // True when the caller asked to join a family and a parent turned them down (for 7 days, until they
    // ask again or set up their own). Only a parent answering changes this: a request to an email that
    // belongs to no family, and one nobody has answered, both stay false, so it cannot be used to find
    // families. Always false once there is a family, without looking. A root field of its own rather
    // than part of `me`, because `me` has no id for the client cache to merge a second query into.
    joinRequestDenied: t.boolean({
      resolve: (_root, _args, ctx) =>
        ctx.familyId === null ? wasJoinRequestDenied(ctx.db, ctx.cognitoSub) : false,
    }),
    joinRequestExpiresAt: t.string({
      nullable: true,
      resolve: async (_root, _args, ctx) => {
        if (ctx.familyId !== null) return null;
        const expiry = await findJoinRequestExpiry(ctx.db, ctx.cognitoSub);
        return expiry && expiry.toISOString();
      },
    }),
    // Null for an id that is not one of this family's profiles, including a
    // malformed id or another family's: the caller learns nothing about those.
    profile: t.field({
      type: ProfileRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { id: t.arg.id() },
      resolve: async (_root, args, ctx) => (await getProfile(ctx.db, ctx.familyId!, String(args.id))) ?? null,
    }),

    family: t.field({
      type: FamilyRef,
      authScopes: { inFamily: true },
      // The id comes from the context, never from an argument.
      resolve: async (_root, _args, ctx) => {
        const family = await getFamily(ctx.db, ctx.familyId!);
        if (!family) throw new GraphQLError('Family not found', { extensions: { code: 'NOT_FOUND' } });
        return family;
      },
    }),
  }),
});

function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

function requireName(value: string, label: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > MAX_NAME_CHARACTERS) {
    throw badInput(`${label} must be 1 to ${MAX_NAME_CHARACTERS} characters`);
  }
  return name;
}

function requirePin(pin: string): void {
  if (!PIN_PATTERN.test(pin)) throw badInput(`PIN must be ${MIN_PIN_DIGITS} to ${MAX_PIN_DIGITS} digits`);
}

function optionalEmoji(value: string | null | undefined): string | undefined {
  const emoji = value?.trim();
  if (!emoji) return undefined;
  // Code points, not `length`: one emoji can be several UTF-16 units.
  if (Array.from(emoji).length > MAX_EMOJI_CHARACTERS) {
    throw badInput(`Emoji must be at most ${MAX_EMOJI_CHARACTERS} characters`);
  }
  return emoji;
}

function optionalColor(value: string | null | undefined): string | undefined {
  const color = value?.trim();
  if (!color) return undefined;
  if (!COLOR.test(color)) throw badInput('Color must look like #3366cc');
  return color;
}

function profileNotFound(): GraphQLError {
  return new GraphQLError('Profile not found', { extensions: { code: 'NOT_FOUND' } });
}

// Not a full address check (a confirmation email is the real one): it catches a typo before a request is made.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireEmail(value: string): string {
  const email = value.trim();
  if (email.length > MAX_EMAIL_CHARACTERS || !EMAIL_PATTERN.test(email)) throw badInput('Enter a valid email address');
  return email;
}

function requireRating(rating: number): void {
  if (rating < MIN_RATING || rating > MAX_RATING) throw badInput(`Rating must be ${MIN_RATING} to ${MAX_RATING}`);
}

function requireGoalYear(year: number): void {
  if (year < MIN_GOAL_YEAR || year > MAX_GOAL_YEAR) throw badInput(`Year must be ${MIN_GOAL_YEAR} to ${MAX_GOAL_YEAR}`);
}

/** A real year, month or day: "2026-02-30" has the right shape and is not one. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return false;
  const [year, month = 1, day = 1] = value.split('-').map(Number) as [number, number?, number?];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < MIN_DATE_YEAR) return false;
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function requireCalendarDate(value: string): void {
  if (!isCalendarDate(value)) throw badInput('Date must look like 2026, 2026-11 or 2026-11-08');
}

function dateChange(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const date = value?.trim() || null;
  if (date !== null) requireCalendarDate(date);
  return date;
}

function requestedFinish(shelf: Shelf, dateRead: string | undefined, dateUnknown: boolean): Finish {
  if (dateRead === undefined && !dateUnknown) return 'today';
  if (shelf !== 'read') throw badInput('Only a book going to the Read shelf has a finish date');
  if (dateRead === undefined) return 'unknown';
  if (dateUnknown) throw badInput('Give either a finish date or say it is unknown, not both');
  requireCalendarDate(dateRead);
  return { dateRead };
}

function requireId(value: string | number): string {
  const id = String(value);
  if (!isUuid(id)) throw badInput('That is not an id');
  return id;
}

function optionalDate(value: string | null | undefined): string | null {
  if (value == null) return null;
  requireCalendarDate(value);
  return value;
}

const readDates = (seen: { dateStarted?: string | null | undefined; dateRead?: string | null | undefined }) => ({
  dateStarted: optionalDate(seen.dateStarted),
  dateRead: optionalDate(seen.dateRead),
});

function requirePercent(percent: number): number {
  if (!Number.isInteger(percent) || percent < 0 || percent > MAX_PERCENT) {
    throw badInput(`The percentage must be a whole number from 0 to ${MAX_PERCENT}`);
  }
  return percent;
}

function requireMoveState(input: typeof MoveStateInput.$inferInput): MoveState {
  const currentPercent = input.currentPercent == null ? null : requirePercent(input.currentPercent);
  const currentPage = input.currentPage ?? null;
  if (currentPage !== null && (currentPage < 0 || currentPage > MAX_PAGE)) throw badInput(`Page must be 0 to ${MAX_PAGE}`);
  if (input.reads.length > MAX_READS) throw badInput(`A book can have at most ${MAX_READS} reads`);
  return {
    shelf: input.shelf,
    dateStarted: optionalDate(input.dateStarted),
    dateRead: optionalDate(input.dateRead),
    currentPage,
    currentPercent,
    reads: input.reads.map((read) => ({ id: requireId(read.id), ...readDates(read) })),
  };
}

function foundEntry(entry: ShelfEntry | undefined): ShelfEntry {
  if (!entry) throw new GraphQLError('Shelf entry not found', { extensions: { code: 'NOT_FOUND' } });
  return entry;
}

async function changedEntry(change: () => Promise<ShelfEntry | undefined>, missing = 'Shelf entry not found') {
  let entry: ShelfEntry | undefined;
  try {
    entry = await change();
  } catch (error) {
    if (error instanceof ReadConflictError || error instanceof UndoRemovalRejectedError) throw conflict(error);
    if (error instanceof TooManyReadsError) {
      throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
    }
    if (
      error instanceof DateInFutureError ||
      error instanceof NotFinishedError ||
      error instanceof NotReadingAgainError ||
      error instanceof StartAfterFinishError ||
      error instanceof ProgressRejectedError ||
      error instanceof UndoRejectedError
    ) {
      throw badInput(error.message);
    }
    throw error;
  }
  if (!entry) throw new GraphQLError(missing, { extensions: { code: 'NOT_FOUND' } });
  return entry;
}

const COLOR = /^#[0-9a-f]{6}$/i;

const CreateProfileInput = builder.inputType('CreateProfileInput', {
  fields: (t) => ({
    name: t.string(),
    emoji: t.string({ required: false }),
    color: t.string({ required: false }),
    isParent: t.boolean({ required: false }),
  }),
});

// A book the catalog could not find, entered by hand.
const ManualBookInput = builder.inputType('ManualBookInput', {
  fields: (t) => ({
    title: t.string(),
    authors: t.stringList(),
    subtitle: t.string({ required: false }),
    pages: t.int({ required: false }),
    releaseYear: t.int({ required: false }),
    isbn13: t.string({ required: false }),
    isbn10: t.string({ required: false }),
    publisher: t.string({ required: false }),
    description: t.string({ required: false }),
  }),
});

/** Trimmed text of 1 to `max` characters. */
function requireText(value: string, label: string, max: number): string {
  const text = value.trim();
  if (text.length < 1 || text.length > max) throw badInput(`${label} must be 1 to ${max} characters`);
  return text;
}

/** The object without its undefined properties, which an optional field cannot hold under exactOptionalPropertyTypes. */
function withoutUndefined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never;
}

/** Trimmed text within a length, or undefined when blank. */
function optionalText(value: string | null | undefined, label: string, max: number): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (text.length > max) throw badInput(`${label} must be at most ${max} characters`);
  return text;
}

/** Digits only (hyphens and spaces are allowed on input), checked for shape, not for the check digit. */
function optionalIsbn(value: string | null | undefined, label: string, shape: RegExp): string | undefined {
  const text = compactIsbn(value ?? '');
  if (!text) return undefined;
  if (!shape.test(text)) throw badInput(`${label} is not the right length or has invalid characters`);
  return text;
}

function optionalInt(value: number | null | undefined, label: string, min: number, max: number): number | undefined {
  if (value == null) return undefined;
  if (value < min || value > max) throw badInput(`${label} must be ${min} to ${max}`);
  return value;
}

function requireManualBook(input: typeof ManualBookInput.$inferInput) {
  const title = requireText(input.title, 'Title', MAX_TITLE_CHARACTERS);
  const authors = input.authors.map((a) => requireText(a, 'Author', MAX_AUTHOR_CHARACTERS));
  if (authors.length < 1 || authors.length > MAX_AUTHORS) throw badInput(`Give 1 to ${MAX_AUTHORS} authors`);
  return withoutUndefined({
    title,
    authors,
    subtitle: optionalText(input.subtitle, 'Subtitle', MAX_SUBTITLE_CHARACTERS),
    pages: optionalInt(input.pages, 'Pages', 1, MAX_PAGE),
    releaseYear: optionalInt(input.releaseYear, 'Release year', MIN_RELEASE_YEAR, MAX_RELEASE_YEAR),
    isbn13: optionalIsbn(input.isbn13, 'ISBN-13', ISBN13_PATTERN),
    isbn10: optionalIsbn(input.isbn10, 'ISBN-10', ISBN10_PATTERN),
    publisher: optionalText(input.publisher, 'Publisher', MAX_PUBLISHER_CHARACTERS),
    description: optionalText(input.description, 'Description', MAX_DESCRIPTION_CHARACTERS),
  });
}

const ParentUnlockRef =builder.objectRef<{ token: string; expiresAt: Date }>('ParentUnlock');
ParentUnlockRef.implement({
  fields: (t) => ({
    // Send this back in the X-Parent-Token header on parent-only calls. It is
    // meant to be held in memory, not stored.
    token: t.exposeString('token'),
    expiresAt: t.string({ resolve: (unlock) => unlock.expiresAt.toISOString() }),
  }),
});

builder.mutationType({
  fields: (t) => ({
    // Checks the family's parent PIN, with a lockout, and returns a short-lived
    // token that makes later requests parents (see parentToken.ts).
    unlockParent: t.field({
      type: ParentUnlockRef,
      authScopes: { inFamily: true },
      complexity: EXPENSIVE,
      args: { pin: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        // A malformed PIN cannot be right, so it is not counted as a guess.
        requirePin(args.pin);
        const familyId = ctx.familyId!;

        const result = await attemptParentUnlock(ctx.db, familyId, args.pin);
        if (result.ok === false && result.reason === 'locked') {
          throw new GraphQLError('Too many wrong PINs. Try again later.', {
            extensions: { code: 'PIN_LOCKED', retryAt: result.until.toISOString() },
          });
        }
        if (result.ok === false) {
          throw new GraphQLError('Incorrect PIN', {
            extensions: { code: 'PIN_INCORRECT', attemptsRemaining: result.attemptsRemaining },
          });
        }
        return ctx.parentTokens.issue({ sub: ctx.cognitoSub, familyId });
      },
    }),

    // Called with each parent action so an active parent stays unlocked. It
    // keeps the original start, so the 15-minute cap still counts from the PIN.
    renewParentUnlock: t.field({
      type: ParentUnlockRef,
      authScopes: { isParent: true },
      resolve: (_root, _args, ctx) =>
        ctx.parentTokens.issue({
          sub: ctx.cognitoSub,
          familyId: ctx.familyId!,
          startedAt: ctx.parentUnlockStartedAt!,
        }),
    }),

    // Adds a reader to the family. Parent-only: a kid in a signed-in browser must
    // not be able to add or impersonate profiles.
    createProfile: t.field({
      type: ProfileRef,
      authScopes: { isParent: true },
      args: { input: t.arg({ type: CreateProfileInput }) },
      resolve: async (_root, { input }, ctx) => {
        const name = requireName(input.name, 'Name');
        const emoji = optionalEmoji(input.emoji);
        const color = optionalColor(input.color);
        try {
          return await createProfile(ctx.db, ctx.familyId!, { name, emoji, color, isParent: input.isParent ?? false });
        } catch (error) {
          if (error instanceof TooManyProfilesError) {
            throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
          }
          throw error;
        }
      },
    }),

    // No PIN, because it is only decoration.
    updateProfileLook: t.field({
      type: ProfileRef,
      authScopes: { inFamily: true },
      args: {
        profileId: t.arg.id(),
        emoji: t.arg.string({ required: false }),
        color: t.arg.string({ required: false }),
      },
      resolve: async (_root, args, ctx) => {
        const look = { emoji: optionalEmoji(args.emoji) ?? null, color: optionalColor(args.color) ?? null };
        const profile = await updateProfileLook(ctx.db, ctx.familyId!, String(args.profileId), look);
        if (!profile) throw profileNotFound();
        return profile;
      },
    }),

    editProfile: t.field({
      type: ProfileRef,
      authScopes: { isParent: true },
      args: { profileId: t.arg.id(), name: t.arg.string(), isParent: t.arg.boolean() },
      resolve: async (_root, args, ctx) => {
        const name = requireName(args.name, 'Name');
        const profile = await editProfile(ctx.db, ctx.familyId!, String(args.profileId), { name, isParent: args.isParent });
        if (!profile) throw profileNotFound();
        return profile;
      },
    }),

    // Kept for one release, for pages opened before editProfile.
    renameProfile: t.field({
      type: ProfileRef,
      authScopes: { isParent: true },
      args: { profileId: t.arg.id(), name: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        const name = requireName(args.name, 'Name');
        const profile = await renameProfile(ctx.db, ctx.familyId!, String(args.profileId), name);
        if (!profile) throw profileNotFound();
        return profile;
      },
    }),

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

    // A target number of books for a year, replacing any earlier one.
    setGoal: t.field({
      type: ReadingGoalRef,
      authScopes: { inFamily: true },
      args: { profileId: t.arg.id(), year: t.arg.int(), target: t.arg.int() },
      resolve: async (_root, args, ctx) => {
        requireGoalYear(args.year);
        if (args.target < 1 || args.target > MAX_GOAL_TARGET) throw badInput(`Target must be 1 to ${MAX_GOAL_TARGET}`);
        const goal = await setGoal(ctx.db, ctx.familyId!, String(args.profileId), args.year, args.target);
        if (!goal) throw new GraphQLError('Profile not found', { extensions: { code: 'NOT_FOUND' } });
        return goal;
      },
    }),

    // Drops the target for a year. Like setGoal, open to any family member.
    removeGoal: t.boolean({
      authScopes: { inFamily: true },
      args: { profileId: t.arg.id(), year: t.arg.int() },
      resolve: async (_root, args, ctx) => {
        requireGoalYear(args.year);
        if (!(await removeGoal(ctx.db, ctx.familyId!, String(args.profileId), args.year))) {
          throw new GraphQLError('Goal not found', { extensions: { code: 'NOT_FOUND' } });
        }
        return true;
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

    // For a book the catalog cannot find. It is kept like an imported one, so it
    // can be shelved by the returned id; it has no catalog id. Nothing ties it
    // to a family, so the only limit on how many a signed-in member can add is
    // the field sizes below.
    addManualBook: t.field({
      type: BookRef,
      authScopes: { inFamily: true },
      args: { input: t.arg({ type: ManualBookInput }) },
      resolve: async (_root, { input }, ctx) => {
        const book = requireManualBook(input);
        const id = await addManualBook(ctx.db, book);
        return {
          id,
          sourceId: null,
          title: book.title,
          authors: book.authors,
          subtitle: book.subtitle ?? null,
          pages: book.pages ?? null,
          releaseYear: book.releaseYear ?? null,
          isbn13: book.isbn13 ?? null,
          isbn10: book.isbn10 ?? null,
          publisher: book.publisher ?? null,
          description: book.description ?? null,
          coverUrl: null,
          seriesName: null,
          seriesPosition: null,
          binding: null,
        };
      },
    }),

    editManualBook: t.field({
      type: BookRef,
      authScopes: { inFamily: true },
      args: { bookId: t.arg.id(), input: t.arg({ type: ManualBookInput }) },
      resolve: async (_root, args, ctx) => {
        const bookId = String(args.bookId);
        const edited = await editManualBook(ctx.db, ctx.familyId!, bookId, requireManualBook(args.input));
        const book = edited ? await getBook(ctx.db, bookId) : undefined;
        if (!book) throw new GraphQLError('Book not found', { extensions: { code: 'NOT_FOUND' } });
        return book;
      },
    }),

    // The zone later dates are stamped in (a finish date, "today", a goal's year). Dates already
    // written are not changed. Parent-only: it decides what day a kid's finish lands on.
    setTimezone: t.field({
      type: FamilyRef,
      authScopes: { isParent: true },
      args: { timezone: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        try {
          await setFamilyTimezone(ctx.db, ctx.familyId!, args.timezone);
        } catch (error) {
          if (error instanceof InvalidTimezoneError) throw badInput(error.message);
          throw error;
        }
        const family = await getFamily(ctx.db, ctx.familyId!);
        if (!family) throw new GraphQLError('Family not found', { extensions: { code: 'NOT_FOUND' } });
        return family;
      },
    }),

    // Deletes a profile with its shelf, progress logs and goals. Parent-only. The
    // family's last profile cannot be deleted.
    deleteProfile: t.boolean({
      authScopes: { isParent: true },
      args: { profileId: t.arg.id() },
      resolve: async (_root, args, ctx) => {
        try {
          if (await deleteProfile(ctx.db, ctx.familyId!, String(args.profileId))) return true;
        } catch (error) {
          if (error instanceof LastProfileError) throw badInput(error.message);
          throw error;
        }
        throw profileNotFound();
      },
    }),

    removeAdult: t.boolean({
      authScopes: { isParent: true },
      args: { accountId: t.arg.id() },
      resolve: async (_root, args, ctx) => {
        try {
          if (await removeAccount(ctx.db, ctx.familyId!, ctx.cognitoSub, String(args.accountId))) return true;
        } catch (error) {
          if (error instanceof RemoveSelfError) throw badInput(error.message);
          if (error instanceof NotInFamilyError) {
            throw new GraphQLError('Not authorized', { extensions: { code: 'FORBIDDEN' } });
          }
          throw error;
        }
        throw new GraphQLError('Account not found', { extensions: { code: 'NOT_FOUND' } });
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

    // Fetches the full record for a search hit and keeps it in our own books
    // table, so shelves refer to our id and survive the catalog changing or
    // going away. Importing the same book again returns the same id.
    importBook: t.field({
      type: BookRef,
      authScopes: { inFamily: true },
      complexity: EXPENSIVE,
      args: { sourceId: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        const book = await viaCatalog(() => ctx.books.getById(args.sourceId.trim()));
        if (!book) throw new GraphQLError('Book not found', { extensions: { code: 'NOT_FOUND' } });
        return { ...book, id: await cacheHardcoverBook(ctx.db, book) };
      },
    }),

    // First-run bootstrap. Only a signed-in user with no family can call it, and
    // the account it links is the caller's own, taken from the verified token.
    createFamily: t.field({
      type: FamilyRef,
      authScopes: { noFamily: true },
      args: {
        familyName: t.arg.string(),
        parentName: t.arg.string(),
        pin: t.arg.string(),
      },
      resolve: async (_root, args, ctx) => {
        const familyName = requireName(args.familyName, 'Family name');
        const parentName = requireName(args.parentName, 'Your name');
        requirePin(args.pin);
        try {
          return await bootstrapFamily(ctx.db, {
            cognitoSub: ctx.cognitoSub,
            // So a later user can name this parent to ask to join.
            email: await ctx.verifiedEmail(),
            familyName,
            parentName,
            pin: args.pin,
          });
        } catch (error) {
          if (error instanceof AlreadyBootstrappedError) {
            throw new GraphQLError('You already have a family', { extensions: { code: 'CONFLICT' } });
          }
          if (error instanceof TooManyFamiliesError) {
            throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
          }
          throw error;
        }
      },
    }),

    // Asks to join the family of the parent with this email, instead of making a new one. It
    // answers the same whether or not that email belongs to a family (so nobody can probe for
    // them); a parent then approves or denies the request in their settings.
    requestToJoin: t.boolean({
      authScopes: { noFamily: true },
      args: { parentEmail: t.arg.string() },
      resolve: async (_root, args, ctx) => {
        const parentEmail = requireEmail(args.parentEmail);
        const email = await ctx.verifiedEmail();
        if (!email) throw badInput('Verify your email address before asking to join a family');
        try {
          await requestToJoin(ctx.db, { cognitoSub: ctx.cognitoSub, email, parentEmail });
        } catch (error) {
          if (error instanceof TooManyJoinRequestsError) {
            throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
          }
          throw error;
        }
        return true;
      },
    }),

    // Lets a person who asked to join into the family. Parent-only, so it needs the PIN.
    approveJoinRequest: t.boolean({
      authScopes: { isParent: true },
      args: { requestId: t.arg.id() },
      resolve: async (_root, args, ctx) => {
        if (!(await approveJoinRequest(ctx.db, ctx.familyId!, String(args.requestId)))) {
          throw new GraphQLError('Request not found', { extensions: { code: 'NOT_FOUND' } });
        }
        return true;
      },
    }),

    denyJoinRequest: t.boolean({
      authScopes: { isParent: true },
      args: { requestId: t.arg.id() },
      resolve: async (_root, args, ctx) => {
        if (!(await denyJoinRequest(ctx.db, ctx.familyId!, String(args.requestId)))) {
          throw new GraphQLError('Request not found', { extensions: { code: 'NOT_FOUND' } });
        }
        return true;
      },
    }),
  }),
});

export const schema = builder.toSchema();
