import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import { withTransaction, type Db } from '../src/db';
import { getGoal, setGoal } from '../src/goals';
import { createProfile, MAX_PROFILES } from '../src/profiles';
import { MAX_READS, ReadConflictError, TooManyReadsError, type Read } from '../src/reads';
import {
  addRead,
  addToShelf,
  CHILD_DELETE_BATCH,
  DateInFutureError,
  finishEntry,
  listShelf,
  NotFinishedError,
  NotReadingAgainError,
  rateEntry,
  readAgain,
  removeEntry,
  removeRead,
  reviewEntry,
  setReadingDates,
  StartAfterFinishError,
  stopReadingAgain,
  updateRead,
  type Finish,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

const migration = (name: string) => readFileSync(join(__dirname, '../../../db/migrations', `${name}.sql`), 'utf8');
const COPY = migration('0027_copy_read_books_into_reads');
const ZERO_UNREAD = migration('0028_zero_read_count_of_unread_books');

describe.skipIf(!endpoint && !localUrl)('reads (live)', () => {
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
  type Reader = Awaited<ReturnType<typeof newReader>>;

  const newBook = async () => {
    const id = await addManualBook(db, { title: 'Test Book', authors: ['A'], pages: 120 });
    bookIds.push(id);
    return id;
  };

  const today = async () =>
    (await sql<{ d: string }>`select (now() at time zone 'America/Chicago')::date::text as d`.execute(db)).rows[0]!.d;

  const shelve = async (f: Reader, shelf: 'to-read' | 'currently-reading' | 'read', finish?: Finish) =>
    (await addToShelf(db, f.familyId, f.kidId, await newBook(), shelf, finish))!;

  const read = async (dateRead = '2025-03-10') => {
    const family = await newReader();
    return { ...family, entry: await shelve(family, 'read', { dateRead }) };
  };

  const move = (
    f: Reader & { entry: { book: { id: string } } },
    shelf: 'to-read' | 'currently-reading' | 'read',
    finish?: Finish,
  ) => addToShelf(db, f.familyId, f.kidId, f.entry.book.id, shelf, finish);

  const current = async (f: Reader) => (await listShelf(db, f.familyId, f.kidId))[0]!;

  const rowsOf = (entryId: string) =>
    db
      .selectFrom('reads')
      .select(['id', 'date_started', 'date_read'])
      .where('shelf_entry_id', '=', entryId)
      .orderBy('date_read')
      .execute();

  const legacy = async (dates: { dateStarted?: string; dateRead?: string } = {}) => {
    const family = await newReader();
    const entry = await shelve(family, 'read', 'unknown');
    await db.deleteFrom('reads').where('shelf_entry_id', '=', entry.id).execute();
    await db
      .updateTable('shelf_entries')
      .set({ date_started: dates.dateStarted ?? null, date_read: dates.dateRead ?? null })
      .where('id', '=', entry.id)
      .execute();
    return { ...family, entry };
  };

  describe('finishing and reading again', () => {
    it('keeps one read for a finished book, on the new entry and on a moved one', async () => {
      const f = await newReader();
      const added = await shelve(f, 'read');
      expect(added).toMatchObject({ readCount: 1, reads: [{ dateRead: await today() }] });
      const moved = await shelve(f, 'currently-reading');
      expect(moved).toMatchObject({ readCount: 0, reads: [] });
      expect(await finishEntry(db, f.familyId, moved.id)).toMatchObject({
        readCount: 1,
        reads: [{ dateStarted: await today() }],
      });
    });

    it('starts again from page 0 today, keeping the earlier read and its finish date', async () => {
      const f = await read();
      const again = await readAgain(db, f.familyId, f.entry.id);
      expect(again).toMatchObject({
        shelf: 'currently-reading',
        currentPage: 0,
        dateStarted: await today(),
        dateRead: '2025-03-10',
        readCount: 1,
        reads: [{ dateRead: '2025-03-10' }],
      });
    });

    it('adds one more read when the book is finished again', async () => {
      const f = await read();
      await readAgain(db, f.familyId, f.entry.id);
      const done = await finishEntry(db, f.familyId, f.entry.id);
      expect(done).toMatchObject({ shelf: 'read', readCount: 2, dateRead: await today(), dateStarted: await today() });
      expect(done!.reads.map((r) => r.dateRead)).toEqual([await today(), '2025-03-10']);
    });

    it('only starts a finished book again', async () => {
      const f = await newReader();
      const entry = await shelve(f, 'currently-reading');
      await expect(readAgain(db, f.familyId, entry.id)).rejects.toThrow(NotFinishedError);
    });

    it('takes the start back to the earlier read’s when reading again is stopped, adding no read', async () => {
      const f = await read();
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '2025-03-01' });
      await readAgain(db, f.familyId, f.entry.id);
      const back = await stopReadingAgain(db, f.familyId, f.entry.id);
      expect(back).toMatchObject({ shelf: 'read', dateStarted: '2025-03-01', dateRead: '2025-03-10', readCount: 1 });
    });

    it('has nothing to stop on a book never finished', async () => {
      const f = await newReader();
      const entry = await shelve(f, 'currently-reading');
      await expect(stopReadingAgain(db, f.familyId, entry.id)).rejects.toThrow(NotReadingAgainError);
    });

    it.each(['to-read', 'currently-reading'] as const)('refuses a move to %s of a book read twice', async (shelf) => {
      const f = await read();
      const added = await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-02' });
      for (const seenRead of [undefined, added!.reads[0]!]) {
        await expect(addToShelf(db, f.familyId, f.kidId, f.entry.book.id, shelf, 'today', seenRead)).rejects.toThrow(
          ReadConflictError,
        );
      }
      expect(await current(f)).toEqual(added);
    });
  });

  describe('the read that was shown', () => {
    const moveOff = (f: Awaited<ReturnType<typeof read>>, seenRead?: Read | null) =>
      addToShelf(db, f.familyId, f.kidId, f.entry.book.id, 'to-read', 'today', seenRead);

    it('is removed by a move when it is exactly the one there', async () => {
      const f = await read();
      expect(await moveOff(f, f.entry.reads[0])).toMatchObject({ shelf: 'to-read', reads: [] });
    });

    it.each([
      ['no read was shown', () => null],
      ['its date has changed', (shown: Read) => ({ ...shown, dateRead: '2025-03-09' })],
      ['it is another read', (shown: Read) => ({ ...shown, id: randomUUID() })],
    ])('keeps a move from changing anything when %s', async (_name, seen) => {
      const f = await read();
      const before = await current(f);
      await expect(moveOff(f, seen(f.entry.reads[0]!))).rejects.toThrow(ReadConflictError);
      expect(await current(f)).toEqual(before);
    });

    it('works for a legacy read, under the entry’s id', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      const [shown] = (await current(f)).reads;
      expect(shown!.id).toBe(f.entry.id);
      expect(await moveOff(f, shown)).toMatchObject({ shelf: 'to-read', reads: [] });
    });

    it('lets a read be removed only with its dates as they are', async () => {
      const f = await read('2025-03-10');
      const added = await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' });
      const [latest, earlier] = added!.reads;
      await expect(removeRead(db, f.familyId, earlier!.id, { ...earlier!, dateRead: null })).rejects.toThrow(
        ReadConflictError,
      );
      expect(await current(f)).toEqual(added);
      expect(await removeRead(db, f.familyId, latest!.id, latest)).toMatchObject({ shelf: 'read', readCount: 1 });
    });

    it('keeps the only read of a book on Read, which removing would move', async () => {
      const f = await read();
      const before = await current(f);
      await expect(removeRead(db, f.familyId, f.entry.reads[0]!.id, f.entry.reads[0])).rejects.toThrow(
        ReadConflictError,
      );
      expect(await current(f)).toEqual(before);
    });

    it('lets the only earlier read of a book being read be removed', async () => {
      const f = await read();
      await readAgain(db, f.familyId, f.entry.id);
      const after = await removeRead(db, f.familyId, f.entry.reads[0]!.id, f.entry.reads[0]);
      expect(after).toMatchObject({ shelf: 'currently-reading', reads: [] });
    });

    it('shows nothing about another family’s read', async () => {
      const mine = { familyId: await createFamily() };
      const theirs = await read();
      const [shown] = theirs.entry.reads;
      expect(await removeRead(db, mine.familyId, shown!.id, { ...shown!, dateRead: null })).toBeUndefined();
      expect(
        await addToShelf(db, mine.familyId, theirs.kidId, theirs.entry.book.id, 'to-read', 'today', null),
      ).toBeUndefined();
    });
  });

  describe('changing the reads', () => {
    it('adds a past read without changing the shelf, and the latest date leads', async () => {
      const f = await newReader();
      const entry = await shelve(f, 'to-read');
      await addRead(db, f.familyId, entry.id, { dateStarted: '2024-01-01', dateRead: '2024-01-09' });
      const after = await addRead(db, f.familyId, entry.id, { dateRead: '2023-05-05' });
      expect(after).toMatchObject({ shelf: 'to-read', readCount: 2, dateRead: '2024-01-09', dateStarted: null });
    });

    it('lists undated reads last, and counts them for no year', async () => {
      const f = await read('2025-03-10');
      const after = await addRead(db, f.familyId, f.entry.id, {});
      expect(after!.reads.map((r) => r.dateRead)).toEqual(['2025-03-10', null]);
      await setGoal(db, f.familyId, f.kidId, 2025, 5);
      expect((await getGoal(db, f.familyId, f.kidId, 2025))!.booksRead).toBe(1);
    });

    it('takes the later recorded of two reads finished the same day as the latest', async () => {
      const f = await read('2025-03-10');
      const after = await addRead(db, f.familyId, f.entry.id, { dateStarted: '2025-03-02', dateRead: '2025-03-10' });
      expect(after!.dateStarted).toBe('2025-03-02');
    });

    it('changes one read’s dates, and the entry follows whichever is then latest', async () => {
      const f = await read('2025-03-10');
      const added = await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' });
      const older = added!.reads[1]!.id;
      expect(await updateRead(db, f.familyId, older, { dateRead: '2025-06-01' })).toMatchObject({
        dateRead: '2025-06-01',
      });
      expect(await updateRead(db, f.familyId, older, { dateRead: null })).toMatchObject({ dateRead: '2025-03-10' });
    });

    it('changes the latest read through the date form', async () => {
      const f = await read('2025-03-10');
      await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' });
      await setReadingDates(db, f.familyId, f.entry.id, { dateRead: '2025-04-01' });
      expect((await rowsOf(f.entry.id)).map((r) => r.date_read)).toEqual(['2024-01-01', '2025-04-01']);
    });

    it('refuses a date in the future or a start after its finish, on an added and a changed read', async () => {
      const f = await read();
      const [own] = f.entry.reads;
      await expect(addRead(db, f.familyId, f.entry.id, { dateRead: '2999-01-01' })).rejects.toThrow(DateInFutureError);
      await expect(updateRead(db, f.familyId, own!.id, { dateStarted: '2999-01-01' })).rejects.toThrow(
        DateInFutureError,
      );
      await expect(
        addRead(db, f.familyId, f.entry.id, { dateStarted: '2025-02-02', dateRead: '2025-02-01' }),
      ).rejects.toThrow(StartAfterFinishError);
      await expect(updateRead(db, f.familyId, own!.id, { dateStarted: '2025-03-11' })).rejects.toThrow(
        StartAfterFinishError,
      );
      expect(await rowsOf(f.entry.id)).toHaveLength(1);
    });

    it('moves a Read book left with no read to Want to read, keeping its rating and review', async () => {
      const f = await read();
      await rateEntry(db, f.familyId, f.entry.id, 4);
      await reviewEntry(db, f.familyId, f.entry.id, 'Good');
      const after = await removeRead(db, f.familyId, f.entry.reads[0]!.id);
      expect(after).toMatchObject({
        shelf: 'to-read',
        rating: 4,
        review: 'Good',
        readCount: 0,
        dateStarted: null,
        dateRead: null,
        reads: [],
      });
    });

    it('keeps a Read book on Read while a read is left', async () => {
      const f = await read('2025-03-10');
      await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' });
      const after = await removeRead(db, f.familyId, f.entry.reads[0]!.id);
      expect(after).toMatchObject({ shelf: 'read', readCount: 1, dateRead: '2024-01-01' });
    });

    it('treats another family’s read and entry, and an unknown id, as missing', async () => {
      const mine = { familyId: await createFamily() };
      const theirs = await read();
      const unrecorded = await legacy({ dateRead: '2025-01-01' });
      for (const id of [theirs.entry.reads[0]!.id, unrecorded.entry.id, randomUUID(), 'abc']) {
        expect(await updateRead(db, mine.familyId, id, { dateRead: null })).toBeUndefined();
        expect(await removeRead(db, mine.familyId, id)).toBeUndefined();
      }
      for (const id of [theirs.entry.id, unrecorded.entry.id]) {
        expect(await addRead(db, mine.familyId, id, {})).toBeUndefined();
        expect(await readAgain(db, mine.familyId, id)).toBeUndefined();
        expect(await stopReadingAgain(db, mine.familyId, id)).toBeUndefined();
      }
      expect((await rowsOf(theirs.entry.id)).map((r) => r.date_read)).toEqual(['2025-03-10']);
      expect(await rowsOf(unrecorded.entry.id)).toEqual([]);
    });

    it(`stops adding past reads and reading again at ${MAX_READS}`, async () => {
      const f = await read();
      const rows = Array.from({ length: MAX_READS - 1 }, () => ({ id: randomUUID(), shelf_entry_id: f.entry.id }));
      await db.insertInto('reads').values(rows).execute();
      await expect(addRead(db, f.familyId, f.entry.id, {})).rejects.toThrow(TooManyReadsError);
      await expect(readAgain(db, f.familyId, f.entry.id)).rejects.toThrow(TooManyReadsError);
    });
  });

  describe('a book on Read with no row', () => {
    it('is listed and counted as one read with its own dates', async () => {
      const f = await legacy({ dateStarted: '2025-01-01', dateRead: '2025-01-05' });
      expect((await current(f)).reads).toEqual([{ id: f.entry.id, dateStarted: '2025-01-01', dateRead: '2025-01-05' }]);
      await setGoal(db, f.familyId, f.kidId, 2025, 5);
      expect((await getGoal(db, f.familyId, f.kidId, 2025))!.booksRead).toBe(1);
    });

    it('has that read written down before it is read again', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      await readAgain(db, f.familyId, f.entry.id);
      expect(await rowsOf(f.entry.id)).toEqual([{ id: f.entry.id, date_started: null, date_read: '2025-01-05' }]);
    });

    it('can have that read changed by the entry’s id', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      expect(await updateRead(db, f.familyId, f.entry.id, { dateRead: '2025-02-02' })).toMatchObject({
        dateRead: '2025-02-02',
      });
    });

    it('keeps that read when a past one is added', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      expect(await addRead(db, f.familyId, f.entry.id, { dateRead: '2020-01-01' })).toMatchObject({ readCount: 2 });
    });

    it('is left with none when moved back', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      expect(await move(f, 'to-read')).toMatchObject({ readCount: 0, dateRead: null, reads: [] });
    });
  });

  describe('a finish date left on a book moved back before reads were kept', () => {
    const leftover = async () => {
      const f = await newReader();
      const entry = await shelve(f, 'to-read');
      await db.updateTable('shelf_entries').set({ date_read: '2025-01-05' }).where('id', '=', entry.id).execute();
      return { ...f, entry };
    };

    it('is not listed', async () => {
      const f = await leftover();
      expect(await current(f)).toMatchObject({ dateRead: null, reads: [] });
    });

    it('is not used by a finish', async () => {
      const f = await leftover();
      expect(await finishEntry(db, f.familyId, f.entry.id)).toMatchObject({ dateRead: await today(), readCount: 1 });
    });
  });

  describe('two changes at once', () => {
    const pairs = <T>(run: () => Promise<T>) => Promise.all(Array.from({ length: 5 }, run));

    it('adds one read for two finishes', async () => {
      await pairs(async () => {
        const f = await newReader();
        const entry = await shelve(f, 'currently-reading');
        await Promise.all([finishEntry(db, f.familyId, entry.id), finishEntry(db, f.familyId, entry.id)]);
        expect(await rowsOf(entry.id)).toHaveLength(1);
      });
    });

    it('leaves the reads matching the shelf after a finish and a move back', async () => {
      await pairs(async () => {
        const f = await newReader();
        const entry = await shelve(f, 'currently-reading');
        await Promise.all([
          finishEntry(db, f.familyId, entry.id),
          addToShelf(db, f.familyId, f.kidId, entry.book.id, 'to-read'),
        ]);
        const after = await current(f);
        expect(await rowsOf(entry.id)).toHaveLength(after.shelf === 'read' ? 1 : 0);
        expect(after.readCount).toBe(after.shelf === 'read' ? 1 : 0);
      });
    });

    it('removes only one of the two reads when both are removed, each as shown', async () => {
      await pairs(async () => {
        const f = await read();
        const added = await addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' });
        const results = await Promise.allSettled(added!.reads.map((one) => removeRead(db, f.familyId, one.id, one)));
        expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(await current(f)).toMatchObject({ shelf: 'read', readCount: 1 });
      });
    });

    it('never removes a finish made as the book, shown as being read, is moved back', async () => {
      await pairs(async () => {
        const f = await newReader();
        const entry = await shelve(f, 'currently-reading');
        const [, moved] = await Promise.allSettled([
          finishEntry(db, f.familyId, entry.id),
          addToShelf(db, f.familyId, f.kidId, entry.book.id, 'to-read', 'today', null),
        ]);
        const after = await current(f);
        // Either the move came first and the finish after it, or the finish did and the move was refused.
        if (moved!.status === 'rejected') expect(moved!.reason).toBeInstanceOf(ReadConflictError);
        expect(after).toMatchObject({ shelf: 'read', readCount: 1 });
      });
    });

    it('never removes a read added as the book is moved off Read', async () => {
      await pairs(async () => {
        const f = await read();
        const [adding] = await Promise.allSettled([
          addRead(db, f.familyId, f.entry.id, { dateRead: '2024-01-01' }),
          addToShelf(db, f.familyId, f.kidId, f.entry.book.id, 'to-read', 'today', f.entry.reads[0]),
        ]);
        expect(adding!.status).toBe('fulfilled');
        expect((await rowsOf(f.entry.id)).map((r) => r.date_read)).toContain('2024-01-01');
      });
    });

    it('keeps a book off the shelf when it is removed as a read is added', async () => {
      await pairs(async () => {
        const f = await read();
        const [added] = await Promise.all([
          addRead(db, f.familyId, f.entry.id, {}),
          removeEntry(db, f.familyId, f.entry.id),
        ]);
        expect(await listShelf(db, f.familyId, f.kidId)).toEqual([]);
        expect(await rowsOf(f.entry.id)).toHaveLength(added ? 2 : 1);
      });
    });
  });

  const removedLongAgo = async (f: Reader & { entry: { id: string } }) => {
    await removeEntry(db, f.familyId, f.entry.id);
    await db
      .updateTable('shelf_entries')
      .set({ removed_at: sql<Date>`now() - interval '2 days'` })
      .where('id', '=', f.entry.id)
      .execute();
    const other = await shelve(f, 'to-read');
    return () => removeEntry(db, f.familyId, other.id);
  };

  it('deletes a removed book with more reads than one batch', async () => {
    const f = await read();
    const rows = Array.from({ length: CHILD_DELETE_BATCH + 200 }, () => ({
      id: randomUUID(),
      shelf_entry_id: f.entry.id,
    }));
    await db.insertInto('reads').values(rows).execute();
    const removeNext = await removedLongAgo(f);
    await removeNext();
    expect(await rowsOf(f.entry.id)).toEqual([]);
  });

  // The migrations change every row they match, so never against the cluster.
  describe.skipIf(!localUrl)('the migrations', () => {
    const run = (statement: string) => withTransaction(db, (trx) => sql.raw(statement).execute(trx));

    it('copy each book on Read once, with its dates or without, under the entry’s id', async () => {
      const dated = await legacy({ dateStarted: '2025-01-01', dateRead: '2025-01-05' });
      const undated = await legacy();
      await run(COPY);
      await run(COPY);
      expect(await rowsOf(dated.entry.id)).toEqual([
        { id: dated.entry.id, date_started: '2025-01-01', date_read: '2025-01-05' },
      ]);
      expect(await rowsOf(undated.entry.id)).toEqual([{ id: undated.entry.id, date_started: null, date_read: null }]);
    });

    it('copy no book that is not on Read, or that has a read already', async () => {
      const f = await read();
      const reading = await shelve(f, 'currently-reading');
      await run(COPY);
      expect(await rowsOf(reading.id)).toEqual([]);
      expect(await rowsOf(f.entry.id)).toHaveLength(1);
    });

    it('leave the goals as they were', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      await setGoal(db, f.familyId, f.kidId, 2025, 5);
      const before = await getGoal(db, f.familyId, f.kidId, 2025);
      await run(COPY);
      expect(await getGoal(db, f.familyId, f.kidId, 2025)).toEqual(before);
      expect(before!.booksRead).toBe(1);
    });

    it('set the read count to 0 only where there is no read', async () => {
      const f = await read();
      const unread = await shelve(f, 'to-read');
      await db.updateTable('shelf_entries').set({ read_count: 1 }).where('id', '=', unread.id).execute();
      await readAgain(db, f.familyId, f.entry.id);
      await run(ZERO_UNREAD);
      const counts = Object.fromEntries((await listShelf(db, f.familyId, f.kidId)).map((e) => [e.id, e.readCount]));
      expect(counts).toEqual({ [unread.id]: 0, [f.entry.id]: 1 });
    });

    const duringCopy = async (change: () => Promise<unknown>) => {
      let commit!: () => void;
      const committing = new Promise<void>((resolve) => (commit = resolve));
      let changed: Promise<unknown> | undefined;
      await withTransaction(db, async (trx) => {
        await sql.raw(COPY).execute(trx);
        if (changed) return;
        changed = change();
        // Long enough for the change to reach the row the copy holds.
        setTimeout(commit, 200);
        await committing;
      });
      await changed;
    };

    it.each([
      [
        'a finish with a new date',
        (f: Awaited<ReturnType<typeof legacy>>) => finishEntry(db, f.familyId, f.entry.id, { dateRead: '2025-02-02' }),
        1,
      ],
      ['reading it again', (f: Awaited<ReturnType<typeof legacy>>) => readAgain(db, f.familyId, f.entry.id), 1],
      ['a move off Read', (f: Awaited<ReturnType<typeof legacy>>) => move(f, 'to-read'), 0],
      // The one read stays for an undo.
      ['the book’s removal', (f: Awaited<ReturnType<typeof legacy>>) => removeEntry(db, f.familyId, f.entry.id), 1],
    ])('never leave a second read after %s during the copy', async (_name, change, expected) => {
      const f = await legacy({ dateRead: '2025-01-05' });
      await duringCopy(() => change(f));
      expect(await rowsOf(f.entry.id)).toHaveLength(expected);
    });

    it('leave no read behind when a removed book is deleted during the copy', async () => {
      const f = await legacy({ dateRead: '2025-01-05' });
      const removeNext = await removedLongAgo(f);
      await duringCopy(removeNext);
      expect(await rowsOf(f.entry.id)).toEqual([]);
    });

    it('add one read when a book is finished as they run', async () => {
      const f = await newReader();
      const entry = await shelve(f, 'currently-reading');
      await duringCopy(() => finishEntry(db, f.familyId, entry.id));
      expect(await rowsOf(entry.id)).toHaveLength(1);
    });
  });
});
