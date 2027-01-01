import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import type { Db } from '../src/db';
import { getGoal, setGoal } from '../src/goals';
import { createProfile, MAX_PROFILES } from '../src/profiles';
import { MAX_READS, ReadConflictError, TooManyReadsError } from '../src/reads';
import {
  addRead,
  addToShelf,
  DateInFutureError,
  finishEntry,
  getFamilyToday,
  listShelf,
  logProgress,
  ProgressRejectedError,
  rateEntry,
  readAgain,
  reviewEntry,
  setReadingDates,
  StartAfterFinishError,
  stopReadingAgain,
  undoMove,
  UndoRejectedError,
  type MoveState,
  type Shelf,
  type ShelfEntry,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('undoing a move (live)', () => {
  let db: Db;
  const families: string[] = [];
  const bookIds: string[] = [];

  beforeAll(() => {
    db = openLiveDatabase(6);
  });

  afterAll(async () => {
    if (families.length) {
      const profiles = db.selectFrom('profiles').select('id').where('family_id', 'in', families);
      const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
      await db.deleteFrom('progress_events').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('reading_goals').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('accounts').where('family_id', 'in', families).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', families).execute();
      await db.deleteFrom('families').where('id', 'in', families).execute();
    }
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  }, 120_000);

  const createFamily = async () => {
    const family = await bootstrapFamily(db, {
      cognitoSub: `test-${randomUUID()}`,
      familyName: 'Test Family',
      parentName: 'Pat',
      pin: '4821',
    });
    families.push(family.id);
    return family.id;
  };

  // Readers share families, as the app takes only so many.
  let shared: Promise<string>;
  let readers = 0;
  const newReader = async () => {
    if (readers % (MAX_PROFILES - 1) === 0) shared = createFamily();
    readers += 1;
    const familyId = await shared;
    const kid = await createProfile(db, familyId, { name: 'Sam' });
    return { familyId, kidId: kid.id };
  };

  const newBook = async () => {
    const id = await addManualBook(db, { title: 'Test Book', authors: ['A'], pages: 120 });
    bookIds.push(id);
    return id;
  };

  async function shelved(shelf: Shelf = 'to-read', dateRead?: string) {
    const reader = await newReader();
    const finish = dateRead ? { dateRead } : 'today';
    const entry = (await addToShelf(db, reader.familyId, reader.kidId, await newBook(), shelf, finish))!;
    return { ...reader, entry };
  }
  type Shelved = Awaited<ReturnType<typeof shelved>>;

  const current = async (f: Shelved) => (await listShelf(db, f.familyId, f.kidId))[0]!;
  const moveTo = async (f: Shelved, shelf: Shelf, finish?: 'unknown' | { dateRead: string }) =>
    (await addToShelf(db, f.familyId, f.kidId, f.entry.book.id, shelf, finish))!;
  const undo = (f: Shelved, before: MoveState, after: MoveState) => undoMove(db, f.familyId, f.entry.id, before, after);

  async function startedAt(page: number) {
    const f = await shelved('currently-reading');
    await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '2025-03-01' });
    await logProgress(db, f.familyId, f.entry.id, { page, source: 'web' });
    return f;
  }

  async function finishedLongAgo() {
    const f = await startedAt(30);
    await finishEntry(db, f.familyId, f.entry.id, { dateRead: '2025-03-10' });
    return f;
  }

  async function beingReadAgain() {
    const f = await finishedLongAgo();
    await readAgain(db, f.familyId, f.entry.id);
    await logProgress(db, f.familyId, f.entry.id, { page: 12, source: 'web' });
    return f;
  }

  const moves: [string, () => Promise<Shelved>, (f: Shelved) => Promise<ShelfEntry | undefined>][] = [
    ['starting a book', () => shelved('to-read'), (f) => moveTo(f, 'currently-reading')],
    ['moving a new book to Read', () => shelved('to-read'), (f) => moveTo(f, 'read')],
    ['finishing with a date not known', () => startedAt(40), (f) => moveTo(f, 'read', 'unknown')],
    ['finishing with an earlier date', () => startedAt(40), (f) => moveTo(f, 'read', { dateRead: '2025-03-02' })],
    ['“I finished it”', () => startedAt(40), (f) => finishEntry(db, f.familyId, f.entry.id)],
    ['finishing again', beingReadAgain, (f) => finishEntry(db, f.familyId, f.entry.id)],
    ['putting a book back on Want to read', () => startedAt(40), (f) => moveTo(f, 'to-read')],
    ['moving Read back to Want to read', finishedLongAgo, (f) => moveTo(f, 'to-read')],
    ['moving Read back to Reading now', finishedLongAgo, (f) => moveTo(f, 'currently-reading')],
    ['“Read it again”', finishedLongAgo, (f) => readAgain(db, f.familyId, f.entry.id)],
    ['“Stop reading again”', beingReadAgain, (f) => stopReadingAgain(db, f.familyId, f.entry.id)],
  ];

  it.each(moves)('puts back the whole entry and its reads after %s', async (_name, arrange, move) => {
    const f = await arrange();
    const before = await current(f);
    const after = (await move(f))!;
    expect(after.shelf).not.toBe(before.shelf);

    expect(await undo(f, before, after)).toEqual(before);
    expect(await current(f)).toEqual(before);
  });

  it('writes a removed read again under its own id', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    await undo(f, before, await moveTo(f, 'to-read'));
    const rows = await db
      .selectFrom('reads')
      .select(['id', 'date_started', 'date_read'])
      .where('shelf_entry_id', '=', f.entry.id)
      .execute();
    expect(rows).toEqual([{ id: before.reads[0]!.id, date_started: '2025-03-01', date_read: '2025-03-10' }]);
  });

  it('puts back the read of a finished book that had no row yet', async () => {
    const f = await shelved('read', '2025-03-10');
    await db.deleteFrom('reads').where('shelf_entry_id', '=', f.entry.id).execute();
    const before = await current(f);
    expect(before.reads).toEqual([{ id: f.entry.id, dateStarted: null, dateRead: '2025-03-10' }]);

    expect(await undo(f, before, await moveTo(f, 'to-read'))).toEqual(before);
  });

  it('keeps a rating and a review changed since the move', async () => {
    const f = await startedAt(40);
    const before = await current(f);
    const after = await moveTo(f, 'read');
    await rateEntry(db, f.familyId, f.entry.id, 4);
    await reviewEntry(db, f.familyId, f.entry.id, 'Good');

    expect(await undo(f, before, after)).toEqual({ ...before, rating: 4, review: 'Good' });
  });

  it('takes the finish off the goal’s count', async () => {
    const f = await startedAt(40);
    const year = Number((await getFamilyToday(db, f.familyId)).slice(0, 4));
    await setGoal(db, f.familyId, f.kidId, year, 5);
    const before = await current(f);
    const after = await moveTo(f, 'read');
    expect((await getGoal(db, f.familyId, f.kidId, year))!.booksRead).toBe(1);

    await undo(f, before, after);
    expect((await getGoal(db, f.familyId, f.kidId, year))!.booksRead).toBe(0);
  });

  it('works out the counts and finish date from the reads, not from what it is told', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');

    const told = { ...before, dateRead: '2001-01-01', dateStarted: '2001-01-01', readCount: 9 };
    expect(await undo(f, told, after)).toEqual(before);
  });

  const refusedUnchanged = async (
    f: Shelved,
    before: MoveState,
    after: MoveState,
    error: new (...args: never[]) => Error,
  ) => {
    const entry = await current(f);
    await expect(undo(f, before, after)).rejects.toThrow(error);
    expect(await current(f)).toEqual(entry);
  };

  it.each<[string, (f: Shelved) => Promise<unknown>]>([
    ['the shelf', (f) => moveTo(f, 'to-read')],
    ['the start date', (f) => setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '2025-02-02' })],
    ['the page', (f) => logProgress(db, f.familyId, f.entry.id, { page: 7, source: 'web' })],
    ['the reads', (f) => addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' })],
  ])('is refused once %s changed after the move', async (_name, change) => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = (await readAgain(db, f.familyId, f.entry.id))!;
    await change(f);

    await refusedUnchanged(f, before, after, ReadConflictError);
  });

  it('is refused once a read’s date changed after the move', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = (await readAgain(db, f.familyId, f.entry.id))!;
    await db.updateTable('reads').set({ date_read: '2025-03-09' }).where('shelf_entry_id', '=', f.entry.id).execute();
    await db.updateTable('shelf_entries').set({ date_read: after.dateRead }).where('id', '=', f.entry.id).execute();

    await refusedUnchanged(f, before, after, ReadConflictError);
  });

  it('is refused the second time', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');
    await undo(f, before, after);

    await refusedUnchanged(f, before, after, ReadConflictError);
  });

  it('lets one of two undos at once through', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');

    const outcomes = await Promise.allSettled([undo(f, before, after), undo(f, before, after)]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((outcomes.find(({ status }) => status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(
      ReadConflictError,
    );
    expect(await current(f)).toEqual(before);
  });

  it.each<[string, () => Promise<string>]>([
    ['another family’s read', async () => (await finishedLongAgo()).entry.id],
    ['another family’s book with no read row', async () => (await shelved('read')).entry.id],
  ])('is refused when the id to write is that of %s', async (_name, otherEntry) => {
    const other = await otherEntry();
    const taken = (
      await db.selectFrom('reads').select('id').where('shelf_entry_id', '=', other).executeTakeFirstOrThrow()
    ).id;
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');
    const told = { ...before, reads: [{ ...before.reads[0]!, id: taken }] };

    await refusedUnchanged(f, told, after, ReadConflictError);
  });

  it('is refused when the id to write is that of another entry whose read has no row', async () => {
    const other = await shelved('read');
    await db.deleteFrom('reads').where('shelf_entry_id', '=', other.entry.id).execute();
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');
    const told = { ...before, reads: [{ ...before.reads[0]!, id: other.entry.id }] };

    await refusedUnchanged(f, told, after, ReadConflictError);
  });

  it('is nothing for another family’s book', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');
    const stranger = await createFamily();

    expect(await undoMove(db, stranger, f.entry.id, before, after)).toBeUndefined();
    expect((await current(f)).shelf).toBe('to-read');
  });

  const FUTURE = '2999-01-01';

  it.each<[string, (before: ShelfEntry) => Partial<MoveState>, new (...args: never[]) => Error]>([
    ['a finish in the future', (b) => ({ reads: [{ ...b.reads[0]!, dateRead: FUTURE }] }), DateInFutureError],
    [
      'a start in the future',
      (b) => ({ reads: [{ ...b.reads[0]!, dateStarted: FUTURE, dateRead: null }] }),
      DateInFutureError,
    ],
    [
      'a start after the finish',
      (b) => ({ reads: [{ ...b.reads[0]!, dateStarted: '2025-04-01' }] }),
      StartAfterFinishError,
    ],
    [
      'a start in the future off Read',
      () => ({ shelf: 'currently-reading', reads: [], dateStarted: FUTURE }),
      DateInFutureError,
    ],
    ['a page past the end', () => ({ currentPage: 121 }), ProgressRejectedError],
  ])('refuses to write %s', async (_name, told, error) => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');

    await refusedUnchanged(f, { ...before, ...told(before) }, after, error);
  });

  it.each<[string, (before: ShelfEntry, after: ShelfEntry) => Partial<MoveState>]>([
    ['the shelf the book is on', (_before, after) => ({ shelf: after.shelf })],
    [
      'a second read at once',
      (b) => ({ reads: [...b.reads, { id: randomUUID(), dateStarted: null, dateRead: null }] }),
    ],
    ['one read twice', (b) => ({ reads: [...b.reads, ...b.reads] })],
    ['a book on Read with no read', () => ({ reads: [] })],
    ['a read id that is not one', (b) => ({ reads: [{ ...b.reads[0]!, id: 'r-1' }] })],
  ])('refuses as no move %s', async (_name, told) => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = await moveTo(f, 'to-read');

    await refusedUnchanged(f, { ...before, ...told(before, after) }, after, UndoRejectedError);
  });

  it('refuses to change the dates of a read the move kept', async () => {
    const f = await finishedLongAgo();
    const before = await current(f);
    const after = (await readAgain(db, f.familyId, f.entry.id))!;
    const told = { ...before, reads: [{ ...before.reads[0]!, dateRead: '2025-03-11' }] };

    await refusedUnchanged(f, told, after, UndoRejectedError);
  });

  it('refuses a read past the most a book can have', async () => {
    const f = await finishedLongAgo();
    await db
      .insertInto('reads')
      .values(Array.from({ length: MAX_READS - 1 }, () => ({ id: randomUUID(), shelf_entry_id: f.entry.id })))
      .execute();
    await db.updateTable('shelf_entries').set({ shelf: 'to-read' }).where('id', '=', f.entry.id).execute();
    const after = await current(f);
    const before = {
      ...after,
      shelf: 'read' as const,
      reads: [...after.reads, { id: randomUUID(), dateStarted: null, dateRead: null }],
    };

    await refusedUnchanged(f, before, after, TooManyReadsError);
  });
});
