import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import type { Db } from '../src/db';
import { DEFAULT_TIMEZONE } from '../src/families';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';
import { createProfile } from '../src/profiles';
import {
  addToShelf,
  CHILD_DELETE_BATCH,
  DateInFutureError,
  finishEntry,
  getBook,
  listCurrentReads,
  listEntriesOfBook,
  listShelf,
  listShelves,
  logProgress,
  MAX_PAGE,
  NotOnReadShelfError,
  ProgressRejectedError,
  rateEntry,
  readAgain,
  removeEntry,
  reviewEntry,
  setDateRead,
  setReadingDates,
  StartAfterFinishError,
  type Finish,
} from '../src/shelf';
import { getGoal, setGoal } from '../src/goals';

describe.skipIf(!endpoint && !localUrl)('shelves (live)', () => {
  let db: Db;
  const families: { familyId: string; sub: string }[] = [];
  const bookIds: string[] = [];

  const newFamily = async () => {
    const sub = `test-${randomUUID()}`;
    const family = await bootstrapFamily(db, {
      cognitoSub: sub,
      familyName: 'Test Family',
      parentName: 'Pat',
      pin: '4821',
    });
    families.push({ familyId: family.id, sub });
    const kid = await createProfile(db, family.id, { name: 'Sam' });
    return { familyId: family.id, kidId: kid.id };
  };

  const newBook = async (title = 'Test Book', extra: { seriesPosition?: number } = {}) => {
    const id = await addManualBook(db, { title, authors: ['Test Author'], pages: 120, ...extra });
    bookIds.push(id);
    return id;
  };

  beforeAll(() => {
    db = openLiveDatabase(4);
  });

  afterAll(async () => {
    // Children first: the foreign keys are NO ACTION, not CASCADE. One statement
    // per table for all the test families (each statement is a slow round trip,
    // and there are dozens of families); a few dozen rows is far under the
    // 3,000-row transaction limit.
    const ids = families.map((f) => f.familyId);
    if (ids.length) {
      const profiles = db.selectFrom('profiles').select('id').where('family_id', 'in', ids);
      const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
      // In batches: a test that fails midway can leave thousands of events, past the 3,000-row transaction limit.
      for (;;) {
        const batch = await db
          .selectFrom('progress_events')
          .select('id')
          .where('shelf_entry_id', 'in', entryIds)
          .limit(1000)
          .execute();
        if (batch.length === 0) break;
        await db
          .deleteFrom('progress_events')
          .where(
            'id',
            'in',
            batch.map((e) => e.id),
          )
          .execute();
      }
      await db.deleteFrom('reading_goals').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('accounts').where('family_id', 'in', ids).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', ids).execute();
      await db.deleteFrom('families').where('id', 'in', ids).execute();
    }
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  }, 120_000);

  const setZone = (familyId: string, zone: string) =>
    db.updateTable('families').set({ timezone: zone }).where('id', '=', familyId).execute();

  // The calendar date right now in a zone, computed by the database.
  const today = async (zone = DEFAULT_TIMEZONE) =>
    (await sql<{ d: string }>`select (now() at time zone ${zone})::date::text as d`.execute(db)).rows[0]!.d;

  it('puts a book on a shelf, with its book, and stamps the start date for currently-reading', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook('Dog Man', { seriesPosition: 2.5 });
    const entry = await addToShelf(db, familyId, kidId, bookId, 'currently-reading');
    expect(entry).toMatchObject({
      profileId: kidId,
      shelf: 'currently-reading',
      rating: null,
      readCount: 0,
      reads: [],
      owned: false,
      tags: [],
      dateRead: null,
      book: { id: bookId, sourceId: null, title: 'Dog Man', authors: ['Test Author'], pages: 120, seriesPosition: 2.5 },
    });
    // No zone set, so the default (Central), as a plain calendar string.
    expect(entry!.dateStarted).toBe(await today());
    expect(entry!.dateAdded).toBe(await today());
  });

  it('stamps the finish date for read, and leaves the start date empty', async () => {
    const { familyId, kidId } = await newFamily();
    const entry = await addToShelf(db, familyId, kidId, await newBook(), 'read');
    expect(entry).toMatchObject({ shelf: 'read', dateStarted: null });
    expect(entry!.dateRead).toBe(await today());
  });

  // Kiritimati is UTC+14 and Pago Pago UTC-11: 25 hours apart, so at any moment
  // they are on different calendar days, and neither can be mistaken for UTC's.
  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('dates entries in the family’s own zone (%s)', async (zone) => {
    const { familyId, kidId } = await newFamily();
    await db.updateTable('families').set({ timezone: zone }).where('id', '=', familyId).execute();
    const entry = await addToShelf(db, familyId, kidId, await newBook(), 'read');
    expect(entry!.dateAdded).toBe(await today(zone));
    expect(entry!.dateRead).toBe(await today(zone));
  });

  it('puts the same instant on different days for families in different zones', async () => {
    const a = await newFamily();
    const b = await newFamily();
    await db.updateTable('families').set({ timezone: 'Pacific/Kiritimati' }).where('id', '=', a.familyId).execute();
    await db.updateTable('families').set({ timezone: 'Pacific/Pago_Pago' }).where('id', '=', b.familyId).execute();
    const [ea, eb] = [
      await addToShelf(db, a.familyId, a.kidId, await newBook(), 'read'),
      await addToShelf(db, b.familyId, b.kidId, await newBook(), 'read'),
    ];
    expect(ea!.dateRead).not.toBe(eb!.dateRead);
  });

  it('moves a book already on a shelf rather than adding a second entry', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook();
    const first = await addToShelf(db, familyId, kidId, bookId, 'to-read');
    const moved = await addToShelf(db, familyId, kidId, bookId, 'currently-reading');
    expect(moved!.id).toBe(first!.id);
    expect(moved).toMatchObject({ shelf: 'currently-reading', dateAdded: first!.dateAdded });
    expect(await listShelf(db, familyId, kidId)).toHaveLength(1);
  });

  it('never overwrites a date someone already set when moving', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook();
    const entry = await addToShelf(db, familyId, kidId, bookId, 'currently-reading');
    await db.updateTable('shelf_entries').set({ date_started: '2025-01-02' }).where('id', '=', entry!.id).execute();
    await addToShelf(db, familyId, kidId, bookId, 'read');
    await addToShelf(db, familyId, kidId, bookId, 'currently-reading');
    expect((await listShelf(db, familyId, kidId))[0]).toMatchObject({
      dateStarted: '2025-01-02',
      shelf: 'currently-reading',
    });
  });

  it('is the same entry, unchanged, when the book is already on that shelf', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook();
    const a = await addToShelf(db, familyId, kidId, bookId, 'to-read');
    const b = await addToShelf(db, familyId, kidId, bookId, 'to-read');
    expect(b).toEqual(a);
  });

  it('keeps one entry when the same book is added twice at once', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook();
    const results = await Promise.all([
      addToShelf(db, familyId, kidId, bookId, 'to-read'),
      addToShelf(db, familyId, kidId, bookId, 'to-read'),
    ]);
    expect(results.every(Boolean)).toBe(true);
    expect(await listShelf(db, familyId, kidId)).toHaveLength(1);
  });

  it('lists a shelf, filtered or all, and only that profile’s', async () => {
    const { familyId, kidId } = await newFamily();
    const other = await createProfile(db, familyId, { name: 'Alex' });
    const [a, b] = [await newBook('A'), await newBook('B')];
    await addToShelf(db, familyId, kidId, a, 'to-read');
    await addToShelf(db, familyId, kidId, b, 'read');
    await addToShelf(db, familyId, other.id, a, 'read');
    expect((await listShelf(db, familyId, kidId)).map((e) => e.book.title).sort()).toEqual(['A', 'B']);
    expect((await listShelf(db, familyId, kidId, 'read')).map((e) => e.book.title)).toEqual(['B']);
    expect(await listShelf(db, familyId, kidId, 'currently-reading')).toEqual([]);
  });

  it('lists several readers’ shelves as it lists each alone, leaving out another family’s', async () => {
    const mine = await newFamily();
    const theirs = await newFamily();
    const other = await createProfile(db, mine.familyId, { name: 'Alex' });
    const [a, b] = [await newBook('A'), await newBook('B')];
    await addToShelf(db, mine.familyId, mine.kidId, a, 'read');
    await addToShelf(db, mine.familyId, other.id, a, 'to-read');
    await addToShelf(db, mine.familyId, mine.kidId, b, 'to-read');
    await addToShelf(db, theirs.familyId, theirs.kidId, a, 'read');

    const together = await listShelves(db, mine.familyId, [mine.kidId, other.id, theirs.kidId, 'nope']);

    expect(together).toHaveLength(3);
    for (const profileId of [mine.kidId, other.id]) {
      expect(together.filter((entry) => entry.profileId === profileId)).toEqual(
        await listShelf(db, mine.familyId, profileId),
      );
    }
  });

  it('treats another family’s profile as missing, for writing and reading', async () => {
    const mine = await newFamily();
    const theirs = await newFamily();
    const bookId = await newBook();
    expect(await addToShelf(db, mine.familyId, theirs.kidId, bookId, 'read')).toBeUndefined();
    expect(await listShelf(db, theirs.familyId, theirs.kidId)).toEqual([]);

    await addToShelf(db, theirs.familyId, theirs.kidId, bookId, 'read');
    expect(await listShelf(db, mine.familyId, theirs.kidId)).toEqual([]);
  });

  it('finds each reader’s own entry for one book, with its reads', async () => {
    const { familyId, kidId } = await newFamily();
    const other = await createProfile(db, familyId, { name: 'Alex' });
    const [asked, another] = [await newBook('A'), await newBook('B')];
    await addToShelf(db, familyId, kidId, asked, 'read');
    await addToShelf(db, familyId, other.id, asked, 'to-read');
    await addToShelf(db, familyId, kidId, another, 'to-read');

    const found = await listEntriesOfBook(db, familyId, [kidId, other.id], asked);

    const alone = async (profileId: string) =>
      (await listShelf(db, familyId, profileId)).find((entry) => entry.book.id === asked);
    expect(found).toHaveLength(2);
    expect(found.find((entry) => entry.profileId === kidId)).toEqual(await alone(kidId));
    expect(found.find((entry) => entry.profileId === other.id)).toEqual(await alone(other.id));
  });

  it('finds no entry for another family’s reader, a malformed id or a book not on the shelf', async () => {
    const mine = await newFamily();
    const theirs = await newFamily();
    const [shelved, unshelved] = [await newBook(), await newBook()];
    await addToShelf(db, theirs.familyId, theirs.kidId, shelved, 'read');

    expect(await listEntriesOfBook(db, mine.familyId, [theirs.kidId], shelved)).toEqual([]);
    expect(await listEntriesOfBook(db, theirs.familyId, [theirs.kidId], 'nope')).toEqual([]);
    expect(await listEntriesOfBook(db, theirs.familyId, ['nope'], shelved)).toEqual([]);
    expect(await listEntriesOfBook(db, theirs.familyId, [theirs.kidId], unshelved)).toEqual([]);
  });

  it('finds no entry for a book that was removed', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await newBook();
    const entry = await addToShelf(db, familyId, kidId, bookId, 'read');
    await removeEntry(db, familyId, entry!.id);

    expect(await listEntriesOfBook(db, familyId, [kidId], bookId)).toEqual([]);
  });

  it('is undefined for a book that does not exist', async () => {
    const { familyId, kidId } = await newFamily();
    expect(await addToShelf(db, familyId, kidId, randomUUID(), 'read')).toBeUndefined();
    expect(await listShelf(db, familyId, kidId)).toEqual([]);
  });

  describe('the finish date of a book going to Read', () => {
    const past = { dateRead: '2004-06-01' };
    const addRead = async (finish: Finish, from?: 'to-read') => {
      const family = await newFamily();
      const bookId = await newBook();
      if (from) await addToShelf(db, family.familyId, family.kidId, bookId, from);
      const entry = await addToShelf(db, family.familyId, family.kidId, bookId, 'read', finish);
      return { ...family, bookId, entry: entry! };
    };

    it.each([undefined, 'to-read' as const])('is today, the given date or nothing (from %s)', async (from) => {
      expect((await addRead('today', from)).entry.dateRead).toBe(await today());
      expect((await addRead(past, from)).entry.dateRead).toBe('2004-06-01');
      expect((await addRead('unknown', from)).entry).toMatchObject({ shelf: 'read', dateRead: null });
    });

    it('is not remembered after the book is moved back', async () => {
      const s = await addRead(past);
      const move = async (shelf: 'to-read' | 'read', finish?: Finish) =>
        (await addToShelf(db, s.familyId, s.kidId, s.bookId, shelf, finish))!.dateRead;
      expect(await move('to-read')).toBeNull();
      expect(await move('read', 'today')).toBe(await today());
      await move('to-read');
      expect(await move('read', 'unknown')).toBeNull();
    });

    it('does not change a book already on Read', async () => {
      const s = await addRead('unknown');
      const again = await addToShelf(db, s.familyId, s.kidId, s.bookId, 'read', past);
      expect(again!.dateRead).toBeNull();
    });

    it('cannot be in the future, and nothing is shelved', async () => {
      const { familyId, kidId } = await newFamily();
      await setZone(familyId, 'Pacific/Pago_Pago');
      const tomorrow = { dateRead: await today('Pacific/Kiritimati') };
      await expect(addToShelf(db, familyId, kidId, await newBook(), 'read', tomorrow)).rejects.toThrow(
        DateInFutureError,
      );
      expect(await listShelf(db, familyId, kidId)).toEqual([]);
    });

    it('can be set and cleared later, moving the book between years’ goals', async () => {
      const s = await addRead('unknown');
      await setGoal(db, s.familyId, s.kidId, 2004, 5);
      await setGoal(db, s.familyId, s.kidId, 2005, 5);
      const counts = async () => [
        (await getGoal(db, s.familyId, s.kidId, 2004))!.booksRead,
        (await getGoal(db, s.familyId, s.kidId, 2005))!.booksRead,
      ];
      expect(await counts()).toEqual([0, 0]);

      expect((await setDateRead(db, s.familyId, s.entry.id, '2004-06-01'))!.dateRead).toBe('2004-06-01');
      expect(await counts()).toEqual([1, 0]);
      await setDateRead(db, s.familyId, s.entry.id, '2005-06-01');
      expect(await counts()).toEqual([0, 1]);
      expect((await setDateRead(db, s.familyId, s.entry.id, null))!.dateRead).toBeNull();
      expect(await counts()).toEqual([0, 0]);
      await db.deleteFrom('reading_goals').where('profile_id', '=', s.kidId).execute();
    });

    it('cannot be set to the future, or on a book that is not on Read', async () => {
      const s = await addRead(past);
      await setZone(s.familyId, 'Pacific/Pago_Pago');
      await expect(setDateRead(db, s.familyId, s.entry.id, await today('Pacific/Kiritimati'))).rejects.toThrow(
        DateInFutureError,
      );
      await addToShelf(db, s.familyId, s.kidId, s.bookId, 'to-read');
      await expect(setDateRead(db, s.familyId, s.entry.id, null)).rejects.toThrow(NotOnReadShelfError);
    });

    it('cannot be set by another family', async () => {
      const theirs = await addRead(past);
      const mine = await newFamily();
      expect(await setDateRead(db, mine.familyId, theirs.entry.id, null)).toBeUndefined();
      expect((await listShelf(db, theirs.familyId, theirs.kidId))[0]!.dateRead).toBe('2004-06-01');
    });
  });

  describe('when a book was started', () => {
    const started = async (shelf: 'currently-reading' | 'read' = 'read') => {
      const family = await newFamily();
      const entry = (await addToShelf(db, family.familyId, family.kidId, await newBook(), shelf))!;
      await setReadingDates(db, family.familyId, entry.id, { dateStarted: '2025-03-01' });
      return { ...family, entry };
    };

    it('is changed and cleared, leaving a date that is not given as it is', async () => {
      const s = await started();
      await setDateRead(db, s.familyId, s.entry.id, '2025-03-10');
      const changed = await setReadingDates(db, s.familyId, s.entry.id, { dateStarted: '2025-03-10' });
      expect(changed).toMatchObject({ dateStarted: '2025-03-10', dateRead: '2025-03-10' });
      const cleared = await setReadingDates(db, s.familyId, s.entry.id, { dateStarted: null });
      expect(cleared).toMatchObject({ dateStarted: null, dateRead: '2025-03-10' });
    });

    it('cannot be after the finish, whichever is changed, and both can move at once', async () => {
      const s = await started();
      await setDateRead(db, s.familyId, s.entry.id, '2025-03-10');
      await expect(setReadingDates(db, s.familyId, s.entry.id, { dateStarted: '2025-03-11' })).rejects.toThrow(
        'finished on Mar 10, 2025',
      );
      await expect(setDateRead(db, s.familyId, s.entry.id, '2025-02-28')).rejects.toThrow('started on Mar 1, 2025');
      const moved = await setReadingDates(db, s.familyId, s.entry.id, {
        dateStarted: '2025-05-01',
        dateRead: '2025-05-02',
      });
      expect(moved).toMatchObject({ dateStarted: '2025-05-01', dateRead: '2025-05-02' });
    });

    it('cannot be in the future', async () => {
      const s = await started('currently-reading');
      const later = { dateStarted: '2999-01-01' };
      await expect(setReadingDates(db, s.familyId, s.entry.id, later)).rejects.toThrow(DateInFutureError);
    });

    it('stops a book being finished before it, but not being finished without a date', async () => {
      const s = await started('currently-reading');
      await expect(finishEntry(db, s.familyId, s.entry.id, { dateRead: '2025-02-28' })).rejects.toThrow(
        StartAfterFinishError,
      );
      await db.updateTable('shelf_entries').set({ date_started: '2999-01-01' }).where('id', '=', s.entry.id).execute();
      expect(await finishEntry(db, s.familyId, s.entry.id)).toMatchObject({ shelf: 'read', dateStarted: null });
    });

    it('is cleared when a book on Want to read goes to Read with an earlier date', async () => {
      const s = await started('currently-reading');
      await addToShelf(db, s.familyId, s.kidId, s.entry.book.id, 'to-read');
      const read = await addToShelf(db, s.familyId, s.kidId, s.entry.book.id, 'read', { dateRead: '2025-02-28' });
      expect(read).toMatchObject({ dateStarted: null, dateRead: '2025-02-28' });
    });

    const finishes: [string, (s: Awaited<ReturnType<typeof started>>) => Promise<unknown>][] = [
      ['“I finished it”', (s) => finishEntry(db, s.familyId, s.entry.id)],
      ['a move to Read', (s) => addToShelf(db, s.familyId, s.kidId, s.entry.book.id, 'read')],
      ['a move with no date known', (s) => addToShelf(db, s.familyId, s.kidId, s.entry.book.id, 'read', 'unknown')],
    ];
    it.each(finishes)(
      'is the new read’s after reading again and %s, with the earlier read kept',
      async (_name, finish) => {
        const s = await started();
        await setDateRead(db, s.familyId, s.entry.id, '2025-03-10');
        await readAgain(db, s.familyId, s.entry.id);
        await finish(s);
        const { reads } = (await listShelf(db, s.familyId, s.kidId))[0]!;
        expect(reads).toHaveLength(2);
        expect(reads).toContainEqual(expect.objectContaining({ dateStarted: '2025-03-01', dateRead: '2025-03-10' }));
        expect(reads).toContainEqual(expect.objectContaining({ dateStarted: await today() }));
      },
    );

    it('can be after the old finish date on a book being read again, and stays with a given finish', async () => {
      const s = await started();
      await setDateRead(db, s.familyId, s.entry.id, '2025-03-10');
      await readAgain(db, s.familyId, s.entry.id);
      const again = await setReadingDates(db, s.familyId, s.entry.id, { dateStarted: '2025-05-01' });
      expect(again).toMatchObject({ dateStarted: '2025-05-01', dateRead: '2025-03-10' });
      await expect(finishEntry(db, s.familyId, s.entry.id, { dateRead: '2025-04-30' })).rejects.toThrow(
        StartAfterFinishError,
      );

      const finished = await finishEntry(db, s.familyId, s.entry.id, { dateRead: '2025-05-09' });
      expect(finished).toMatchObject({ shelf: 'read', dateStarted: '2025-05-01', dateRead: '2025-05-09' });
    });

    it('is not stamped again on a read book once cleared', async () => {
      const s = await started();
      await setReadingDates(db, s.familyId, s.entry.id, { dateStarted: null });
      await expect(logProgress(db, s.familyId, s.entry.id, { page: 1, source: 'web' })).rejects.toThrow(
        ProgressRejectedError,
      );
      expect((await listShelf(db, s.familyId, s.kidId))[0]!.dateStarted).toBeNull();
    });

    it('cannot be set by another family', async () => {
      const theirs = await started();
      const mine = await newFamily();
      expect(await setReadingDates(db, mine.familyId, theirs.entry.id, { dateStarted: null })).toBeUndefined();
    });
  });

  describe('editing an entry', () => {
    const shelved = async (shelf: 'to-read' | 'currently-reading' | 'read' = 'currently-reading') => {
      const family = await newFamily();
      const entry = await addToShelf(db, family.familyId, family.kidId, await newBook(), shelf);
      return { ...family, entry: entry! };
    };
    it('rates, re-rates and clears', async () => {
      const { familyId, entry } = await shelved();
      expect((await rateEntry(db, familyId, entry.id, 4))!.rating).toBe(4);
      expect((await rateEntry(db, familyId, entry.id, 2))!.rating).toBe(2);
      expect((await rateEntry(db, familyId, entry.id, null))!.rating).toBeNull();
    });

    it('does not rate a book onto the wrong shelf or change anything else', async () => {
      const { familyId, entry } = await shelved('to-read');
      const rated = await rateEntry(db, familyId, entry.id, 5);
      expect(rated).toMatchObject({ shelf: 'to-read', dateRead: null, review: null });
    });

    it('writes and clears a review', async () => {
      const { familyId, entry } = await shelved();
      expect((await reviewEntry(db, familyId, entry.id, 'Loved it 🐶'))!.review).toBe('Loved it 🐶');
      expect((await reviewEntry(db, familyId, entry.id, null))!.review).toBeNull();
    });

    it('finishes a book: read shelf, finish date today in the family’s zone, start date kept', async () => {
      const { familyId, entry } = await shelved('currently-reading');
      const done = await finishEntry(db, familyId, entry.id);
      expect(done).toMatchObject({ shelf: 'read', dateStarted: entry.dateStarted, rating: null, readCount: 1 });
      expect(done!.reads).toHaveLength(1);
      expect(done!.dateRead).toBe(await today());
    });

    it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
      'stamps the finish date in the family zone (%s)',
      async (zone) => {
        const { familyId, entry } = await shelved('to-read');
        await setZone(familyId, zone);
        expect((await finishEntry(db, familyId, entry.id))!.dateRead).toBe(await today(zone));
      },
    );

    it('uses the date given, and a later finish without one keeps it', async () => {
      // Never started, so that a past date is not before the start.
      const { familyId, entry } = await shelved('to-read');
      expect((await finishEntry(db, familyId, entry.id, { dateRead: '2025-12-31' }))!.dateRead).toBe('2025-12-31');
      expect((await finishEntry(db, familyId, entry.id))!.dateRead).toBe('2025-12-31');
      expect((await finishEntry(db, familyId, entry.id, { dateRead: '2026-01-01' }))!.dateRead).toBe('2026-01-01');
    });

    it('sets the rating with the finish, and keeps the existing one when none is given', async () => {
      const { familyId, entry } = await shelved();
      expect((await finishEntry(db, familyId, entry.id, { rating: 5 }))!.rating).toBe(5);
      expect((await finishEntry(db, familyId, entry.id))!.rating).toBe(5);
    });

    it('refuses a finish date after the family’s today, and changes nothing', async () => {
      const { familyId, entry } = await shelved('currently-reading');
      // Kiritimati is always at least a calendar day ahead of Pago Pago.
      await setZone(familyId, 'Pacific/Pago_Pago');
      await expect(
        finishEntry(db, familyId, entry.id, { dateRead: await today('Pacific/Kiritimati'), rating: 3 }),
      ).rejects.toThrow(DateInFutureError);
      expect((await listShelf(db, familyId, entry.profileId))[0]).toMatchObject({
        shelf: 'currently-reading',
        dateRead: null,
        rating: null,
      });
    });

    it('accepts a date that is today only because of the family’s zone', async () => {
      const { familyId, entry } = await shelved('currently-reading');
      await setZone(familyId, 'Pacific/Kiritimati');
      const date = await today('Pacific/Kiritimati');
      expect((await finishEntry(db, familyId, entry.id, { dateRead: date }))!.dateRead).toBe(date);
    });

    it('treats another family’s entry, and a malformed or unknown id, as missing, for every edit', async () => {
      const mine = await newFamily();
      const theirs = await shelved('currently-reading');
      for (const id of [theirs.entry.id, randomUUID(), 'abc', '', "x'; --"]) {
        expect(await rateEntry(db, mine.familyId, id, 5)).toBeUndefined();
        expect(await reviewEntry(db, mine.familyId, id, 'mine now')).toBeUndefined();
        expect(await finishEntry(db, mine.familyId, id)).toBeUndefined();
      }
      expect((await listShelf(db, theirs.familyId, theirs.entry.profileId))[0]).toMatchObject({
        shelf: 'currently-reading',
        rating: null,
        review: null,
        dateRead: null,
      });
    });
  });

  describe('removing an entry', () => {
    const eventCount = async (entryId: string) =>
      Number(
        (
          await db
            .selectFrom('progress_events')
            .select((eb) => eb.fn.countAll<string>().as('n'))
            .where('shelf_entry_id', '=', entryId)
            .executeTakeFirstOrThrow()
        ).n,
      );
    // Bulk-inserts log rows directly, a chunk per statement.
    const addEvents = async (entryId: string, count: number) => {
      for (let done = 0; done < count; done += 1000) {
        const rows = Array.from({ length: Math.min(1000, count - done) }, () => ({
          id: randomUUID(),
          shelf_entry_id: entryId,
          page: 1,
          pages_read: 1,
          source: 'web' as const,
        }));
        await db.insertInto('progress_events').values(rows).execute();
      }
    };
    const shelved = async () => {
      const family = await newFamily();
      const entry = await addToShelf(db, family.familyId, family.kidId, await newBook(), 'currently-reading');
      return { ...family, entry: entry! };
    };

    const removeForGood = async (s: Awaited<ReturnType<typeof shelved>>) => {
      expect(await removeEntry(db, s.familyId, s.entry.id)).toBe(true);
      await db
        .updateTable('shelf_entries')
        .set({ removed_at: sql<Date>`now() - interval '2 days'` })
        .where('id', '=', s.entry.id)
        .execute();
      const other = await addToShelf(db, s.familyId, s.kidId, await newBook(), 'to-read');
      expect(await removeEntry(db, s.familyId, other!.id)).toBe(true);
    };

    it('deletes the entry and its log, and leaves the book and everything else', async () => {
      const s = await shelved();
      const other = await addToShelf(db, s.familyId, s.kidId, await newBook('Other'), 'currently-reading');
      await logProgress(db, s.familyId, s.entry.id, { pagesRead: 10, source: 'web' });
      await logProgress(db, s.familyId, s.entry.id, { pagesRead: 10, source: 'web' });
      await logProgress(db, s.familyId, other!.id, { pagesRead: 5, source: 'web' });

      await removeForGood(s);
      expect((await listShelf(db, s.familyId, s.kidId)).map((e) => e.id)).toEqual([other!.id]);
      expect(await eventCount(s.entry.id)).toBe(0);
      expect(await eventCount(other!.id)).toBe(1);
      expect(
        await db.selectFrom('books').select('id').where('id', '=', s.entry.book.id).executeTakeFirst(),
      ).toBeDefined();
    });

    // 3,200 is past DSQL's 3,000-row transaction limit, so one delete cannot do it.
    it.each([0, CHILD_DELETE_BATCH, 3200])(
      'deletes a removed entry with %i log events',
      async (count) => {
        const s = await shelved();
        await addEvents(s.entry.id, count);
        expect(await eventCount(s.entry.id)).toBe(count);
        await removeForGood(s);
        expect(await eventCount(s.entry.id)).toBe(0);
        expect(await listShelf(db, s.familyId, s.kidId)).toEqual([]);
      },
      60_000,
    );

    it('can put the same book back afterwards, as a fresh entry', async () => {
      const s = await shelved();
      await removeEntry(db, s.familyId, s.entry.id);
      const again = await addToShelf(db, s.familyId, s.kidId, s.entry.book.id, 'to-read');
      expect(again).toMatchObject({ shelf: 'to-read', currentPage: null });
      expect(again!.id).not.toBe(s.entry.id);
    });

    it('is false the second time, and nothing can be logged on a removed entry', async () => {
      const s = await shelved();
      expect(await removeEntry(db, s.familyId, s.entry.id)).toBe(true);
      expect(await removeEntry(db, s.familyId, s.entry.id)).toBe(false);
      expect(await logProgress(db, s.familyId, s.entry.id, { pagesRead: 5, source: 'web' })).toBeUndefined();
      expect(await eventCount(s.entry.id)).toBe(0);
    });

    it('does not touch another family’s entry, or a malformed or unknown id', async () => {
      const mine = await newFamily();
      const theirs = await shelved();
      await addEvents(theirs.entry.id, 3);
      for (const id of [theirs.entry.id, randomUUID(), 'abc', '', "x'; --"]) {
        expect(await removeEntry(db, mine.familyId, id)).toBe(false);
      }
      expect(await listShelf(db, theirs.familyId, theirs.kidId)).toHaveLength(1);
      expect(await eventCount(theirs.entry.id)).toBe(3);
    });
  });

  describe('looking up a book', () => {
    it('returns the stored book by our id, with the series position as a number', async () => {
      const id = await newBook('Lookup Book', { seriesPosition: 2.5 });
      expect(await getBook(db, id)).toMatchObject({
        id,
        sourceId: null,
        title: 'Lookup Book',
        authors: ['Test Author'],
        pages: 120,
        seriesPosition: 2.5,
      });
    });

    it('is undefined for an unknown or malformed id', async () => {
      for (const id of [randomUUID(), 'abc', '', "x'; --"]) expect(await getBook(db, id)).toBeUndefined();
    });
  });

  describe('logging progress', () => {
    const start = async (shelf: 'to-read' | 'currently-reading' | 'read' = 'currently-reading') => {
      const family = await newFamily();
      const bookId = await newBook(); // 120 pages
      const entry = await addToShelf(db, family.familyId, family.kidId, bookId, shelf);
      return { ...family, bookId, entry: entry! };
    };
    const events = (entryId: string) =>
      db
        .selectFrom('progress_events')
        .select(['page', 'pages_read', 'source'])
        .where('shelf_entry_id', '=', entryId)
        .orderBy('at')
        .execute();
    const current = async (f: { familyId: string; kidId: string }) => (await listShelf(db, f.familyId, f.kidId))[0]!;

    it('adds pages read to the current page and logs each one', async () => {
      const s = await start();
      expect((await logProgress(db, s.familyId, s.entry.id, { pagesRead: 20, source: 'web' }))!.currentPage).toBe(20);
      expect((await logProgress(db, s.familyId, s.entry.id, { pagesRead: 30, source: 'web' }))!.currentPage).toBe(50);
      expect(await events(s.entry.id)).toEqual([
        { page: 20, pages_read: 20, source: 'web' },
        { page: 50, pages_read: 30, source: 'web' },
      ]);
    });

    it('takes a page, logs how far it moved, and logs zero for a correction backwards', async () => {
      const s = await start();
      await logProgress(db, s.familyId, s.entry.id, { page: 40, source: 'web' });
      await logProgress(db, s.familyId, s.entry.id, { page: 100, source: 'web' });
      const back = await logProgress(db, s.familyId, s.entry.id, { page: 80, source: 'web' });
      expect(back!.currentPage).toBe(80);
      expect((await events(s.entry.id)).map((e) => [e.page, e.pages_read])).toEqual([
        [40, 40],
        [100, 60],
        [80, 0],
      ]);
    });

    it('starts a to-read book, stamping the start date in the family zone', async () => {
      const s = await start('to-read');
      await setZone(s.familyId, 'Pacific/Kiritimati');
      const entry = await logProgress(db, s.familyId, s.entry.id, { pagesRead: 5, source: 'web' });
      expect(entry).toMatchObject({
        shelf: 'currently-reading',
        currentPage: 5,
        dateStarted: await today('Pacific/Kiritimati'),
      });
    });

    it('keeps a start date that is already set', async () => {
      const s = await start();
      await db.updateTable('shelf_entries').set({ date_started: '2025-01-02' }).where('id', '=', s.entry.id).execute();
      expect((await logProgress(db, s.familyId, s.entry.id, { pagesRead: 5, source: 'web' }))!.dateStarted).toBe(
        '2025-01-02',
      );
    });

    it('refuses to go past the last page, logging and changing nothing', async () => {
      const s = await start();
      await logProgress(db, s.familyId, s.entry.id, { page: 100, source: 'web' });
      await expect(logProgress(db, s.familyId, s.entry.id, { page: 121, source: 'web' })).rejects.toThrow(
        ProgressRejectedError,
      );
      await expect(logProgress(db, s.familyId, s.entry.id, { pagesRead: 21, source: 'web' })).rejects.toThrow(
        /120 pages/,
      );
      expect((await current(s)).currentPage).toBe(100);
      expect(await events(s.entry.id)).toHaveLength(1);
      expect((await logProgress(db, s.familyId, s.entry.id, { page: 120, source: 'web' }))!.currentPage).toBe(120);
    });

    it('caps a book with no page count at MAX_PAGE', async () => {
      const s = await start();
      await db.updateTable('books').set({ pages: null }).where('id', '=', s.bookId).execute();
      await expect(logProgress(db, s.familyId, s.entry.id, { page: MAX_PAGE + 1, source: 'web' })).rejects.toThrow(
        ProgressRejectedError,
      );
      expect((await logProgress(db, s.familyId, s.entry.id, { page: MAX_PAGE, source: 'web' }))!.currentPage).toBe(
        MAX_PAGE,
      );
    });

    it('refuses a finished book, logging and changing nothing', async () => {
      const s = await start('read');
      await expect(logProgress(db, s.familyId, s.entry.id, { pagesRead: 10, source: 'web' })).rejects.toThrow(
        /already finished/,
      );
      expect(await events(s.entry.id)).toEqual([]);
      expect(await current(s)).toMatchObject({ shelf: 'read', currentPage: null });
    });

    it('counts two simultaneous logs both, as a conflict retried', async () => {
      const s = await start();
      await Promise.all([
        logProgress(db, s.familyId, s.entry.id, { pagesRead: 10, source: 'web' }),
        logProgress(db, s.familyId, s.entry.id, { pagesRead: 10, source: 'web' }),
      ]);
      expect((await current(s)).currentPage).toBe(20);
      expect(await events(s.entry.id)).toHaveLength(2);
    });

    it('treats another family’s entry and a bad id as missing, logging nothing', async () => {
      const mine = await newFamily();
      const theirs = await start();
      for (const id of [theirs.entry.id, randomUUID(), 'abc', '']) {
        expect(await logProgress(db, mine.familyId, id, { pagesRead: 5, source: 'web' })).toBeUndefined();
      }
      expect(await events(theirs.entry.id)).toEqual([]);
      expect((await current(theirs)).currentPage).toBeNull();
    });
  });

  describe('what the family is reading', () => {
    it('lists only the family’s own Reading now books, with no rating, review, page or date', async () => {
      const mine = await newFamily();
      const theirs = await newFamily();
      const reading = await newBook('Holes');
      const entry = await addToShelf(db, mine.familyId, mine.kidId, reading, 'currently-reading');
      await logProgress(db, mine.familyId, entry!.id, { page: 12, source: 'web' });
      await rateEntry(db, mine.familyId, entry!.id, 4);
      await addToShelf(db, mine.familyId, mine.kidId, await newBook(), 'to-read');
      await addToShelf(db, mine.familyId, mine.kidId, await newBook(), 'read');
      await addToShelf(db, theirs.familyId, theirs.kidId, await newBook(), 'currently-reading');

      const reads = await listCurrentReads(db, mine.familyId);
      expect(reads).toEqual([
        { profileId: mine.kidId, book: expect.objectContaining({ id: reading, title: 'Holes' }) },
      ]);
    });

    it('puts the most recently changed book first', async () => {
      const { familyId, kidId } = await newFamily();
      const first = await newBook('First');
      const second = await newBook('Second');
      const earlier = await addToShelf(db, familyId, kidId, first, 'currently-reading');
      await addToShelf(db, familyId, kidId, second, 'currently-reading');
      expect((await listCurrentReads(db, familyId)).map((read) => read.book.id)).toEqual([second, first]);

      await logProgress(db, familyId, earlier!.id, { page: 3, source: 'web' });
      expect((await listCurrentReads(db, familyId)).map((read) => read.book.id)).toEqual([first, second]);
    });
  });

  it.each(['', 'abc', "x'; drop table books; --"])(
    'is undefined, not a server error, for the malformed id %j',
    async (bad) => {
      const { familyId, kidId } = await newFamily();
      const bookId = await newBook();
      expect(await addToShelf(db, familyId, bad, bookId, 'read')).toBeUndefined();
      expect(await addToShelf(db, familyId, kidId, bad, 'read')).toBeUndefined();
      expect(await listShelf(db, familyId, bad)).toEqual([]);
    },
  );
});
