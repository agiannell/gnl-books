import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import { exportGoodreadsCsv } from '../src/csv';
import type { Db } from '../src/db';
import { getGoal, setGoal } from '../src/goals';
import { createProfile, MAX_PROFILES } from '../src/profiles';
import { ReadConflictError } from '../src/reads';
import {
  addRead,
  addToShelf,
  DateInFutureError,
  finishEntry,
  listProgressDays,
  listShelf,
  logProgress,
  readAgain,
  removeEntry,
  removeRead,
  setReadingDates,
  StartAfterFinishError,
  stopReadingAgain,
  undoMove,
  undoRemoval,
  updateRead,
  type Finish,
  type Shelf,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('partial dates (live)', () => {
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

  const shelve = async (shelf: Shelf, finish?: Finish) => {
    const reader = await newReader();
    const bookId = await addManualBook(db, { title: 'Test Book', authors: ['A'], pages: 120 });
    bookIds.push(bookId);
    const entry = (await addToShelf(db, reader.familyId, reader.kidId, bookId, shelf, finish))!;
    return { ...reader, bookId, entry };
  };
  type Shelved = Awaited<ReturnType<typeof shelve>>;

  const current = async (f: Shelved) => (await listShelf(db, f.familyId, f.kidId))[0]!;
  const moveTo = async (f: Shelved, shelf: Shelf, finish?: Finish) =>
    (await addToShelf(db, f.familyId, f.kidId, f.bookId, shelf, finish))!;

  const today = async () =>
    (await sql<{ d: string }>`select (now() at time zone 'America/Chicago')::date::text as d`.execute(db)).rows[0]!.d;

  const storedColumns = ['date_started', 'date_started_precision', 'date_read', 'date_read_precision'] as const;
  const storedEntry = (f: Shelved) =>
    db.selectFrom('shelf_entries').select(storedColumns).where('id', '=', f.entry.id).executeTakeFirstOrThrow();
  const storedReads = (f: Shelved) =>
    db.selectFrom('reads').select(storedColumns).where('shelf_entry_id', '=', f.entry.id).execute();

  const columns = (
    date_started: string | null,
    date_started_precision: 'year' | 'month' | null,
    date_read: string | null,
    date_read_precision: 'year' | 'month' | null,
  ) => ({ date_started, date_started_precision, date_read, date_read_precision });

  const finished = async (dateStarted: string | null, dateRead: string | null) => {
    const f = await shelve('read', 'unknown');
    await setReadingDates(db, f.familyId, f.entry.id, { dateStarted, dateRead });
    return f;
  };

  const savedBefore = async () => {
    const f = await shelve('read', 'unknown');
    const dates = { date_started: '1998-01-01', date_read: '1998-06-01' };
    await db.updateTable('reads').set(dates).where('shelf_entry_id', '=', f.entry.id).execute();
    await db.updateTable('shelf_entries').set(dates).where('id', '=', f.entry.id).execute();
    return f;
  };

  describe('a full date saved before', () => {
    const dates = { dateStarted: '1998-01-01', dateRead: '1998-06-01' };

    it('reads back as it was, on the entry and its read', async () => {
      const entry = await current(await savedBefore());

      expect(entry).toMatchObject(dates);
      expect(entry.reads).toMatchObject([dates]);
    });

    it('is exported', async () => {
      const f = await savedBefore();

      expect(await exportGoodreadsCsv(db, f.familyId, f.kidId)).toContain(',1998/06/01,');
    });

    it('is unchanged by a move off Read and its undo', async () => {
      const f = await savedBefore();
      const before = await current(f);
      const after = await moveTo(f, 'to-read');

      expect(await undoMove(db, f.familyId, f.entry.id, before, after)).toEqual(before);
      expect(await storedReads(f)).toEqual([columns('1998-01-01', null, '1998-06-01', null)]);
    });
  });

  describe('saving', () => {
    it.each([
      ['1998', '1998-01-01', 'year' as const],
      ['1998-06', '1998-06-01', 'month' as const],
      ['1998-06-14', '1998-06-14', null],
    ])('stores %s as %s with precision %s, on the read and the entry', async (text, day, precision) => {
      const f = await finished(text, text);

      expect(await current(f)).toMatchObject({
        dateStarted: text,
        dateRead: text,
        reads: [{ dateStarted: text, dateRead: text }],
      });
      const stored = columns(day, precision, day, precision);
      expect(await storedEntry(f)).toEqual(stored);
      expect(await storedReads(f)).toEqual([stored]);
    });

    it.each([
      ['more exact', '1998', '1998-01-01', columns('1998-01-01', null, '1998-01-01', null)],
      ['less exact', '1998-06-14', '1998', columns('1998-01-01', 'year', '1998-01-01', 'year')],
      ['cleared', '1998-06', null, columns(null, null, null, null)],
    ])('replaces both the date and its precision when %s', async (_name, from, to, stored) => {
      const f = await finished(from, from);
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: to, dateRead: to });

      expect(await storedEntry(f)).toEqual(stored);
      expect(await storedReads(f)).toEqual([stored]);
    });

    it('replaces both on a book being read', async () => {
      const f = await shelve('currently-reading');
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '1998' });
      expect(await storedEntry(f)).toEqual(columns('1998-01-01', 'year', null, null));

      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '1998-06-14' });
      expect(await storedEntry(f)).toEqual(columns('1998-06-14', null, null, null));
    });

    it('takes the precision of the read that is latest once another is removed', async () => {
      const f = await finished(null, '1998-06-14');
      const added = (await addRead(db, f.familyId, f.entry.id, { dateRead: '1999' }))!;

      await removeRead(db, f.familyId, added.reads[0]!.id, added.reads[0]);

      expect(await storedEntry(f)).toEqual(columns(null, null, '1998-06-14', null));
    });

    it('writes a legacy read with the entry’s precisions', async () => {
      const f = await finished('1998', '1998-06');
      await db.deleteFrom('reads').where('shelf_entry_id', '=', f.entry.id).execute();

      await readAgain(db, f.familyId, f.entry.id);

      expect(await storedReads(f)).toEqual([columns('1998-01-01', 'year', '1998-06-01', 'month')]);
    });
  });

  describe('a date the app stamps', () => {
    it('is a full one when a book with a partial start is read again', async () => {
      const f = await finished('1998', '1998-06');

      const again = (await readAgain(db, f.familyId, f.entry.id))!;

      expect(again).toMatchObject({ dateStarted: await today(), dateRead: '1998-06' });
      expect(await storedEntry(f)).toEqual(columns(await today(), null, '1998-06-01', 'month'));
    });

    it('brings back the partial start when reading again is stopped', async () => {
      const f = await finished('1998', '1998-06');
      await readAgain(db, f.familyId, f.entry.id);

      await stopReadingAgain(db, f.familyId, f.entry.id);

      expect(await storedEntry(f)).toEqual(columns('1998-01-01', 'year', '1998-06-01', 'month'));
    });

    it('is a full one when a book with a partial finish is finished again', async () => {
      const f = await finished(null, '1998');
      await readAgain(db, f.familyId, f.entry.id);

      const done = (await finishEntry(db, f.familyId, f.entry.id))!;

      expect(done.reads.map((read) => read.dateRead)).toEqual([await today(), '1998']);
      expect(await storedEntry(f)).toEqual(columns(await today(), null, await today(), null));
    });

    const starts: [string, (f: Shelved) => Promise<unknown>][] = [
      ['moving it to Reading now', (f) => moveTo(f, 'currently-reading')],
      ['logging a page', (f) => logProgress(db, f.familyId, f.entry.id, { page: 5, source: 'web' })],
    ];
    const toRead = async (date_started: string | null) => {
      const f = await shelve('to-read');
      await db
        .updateTable('shelf_entries')
        .set({ date_started, date_started_precision: 'year' })
        .where('id', '=', f.entry.id)
        .execute();
      return f;
    };

    it.each(starts)('keeps a partial start through %s', async (_name, start) => {
      const f = await toRead('1998-01-01');
      await start(f);

      expect((await current(f)).dateStarted).toBe('1998');
    });

    it.each(starts)('has no precision left over from a cleared date after %s', async (_name, start) => {
      const f = await toRead(null);
      await start(f);

      expect(await storedEntry(f)).toEqual(columns(await today(), null, null, null));
    });

    it('is a full one on a book first shelved as finished today', async () => {
      const f = await shelve('read');

      expect(await storedReads(f)).toEqual([columns(null, null, await today(), null)]);
    });
  });

  describe('a partial date given with a move', () => {
    it('is saved on a new book', async () => {
      const f = await shelve('read', { dateRead: '1998-06' });

      expect(await storedEntry(f)).toEqual(columns(null, null, '1998-06-01', 'month'));
      expect(await storedReads(f)).toEqual([columns(null, null, '1998-06-01', 'month')]);
    });

    it.each([
      ['keeps', '1998-06', '1998', '1998-06'],
      ['drops', '1999', '1998-06', null],
    ])('%s a start of %s that Want to read hides, finishing in %s', async (_name, start, dateRead, kept) => {
      const f = await shelve('currently-reading');
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: start });
      await moveTo(f, 'to-read');

      expect((await moveTo(f, 'read', { dateRead })).reads).toMatchObject([{ dateStarted: kept, dateRead }]);
    });

    it('is refused before the start a reader can see, naming both as given', async () => {
      const f = await shelve('currently-reading');
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '1999' });

      await expect(finishEntry(db, f.familyId, f.entry.id, { dateRead: '1998-06' })).rejects.toThrow(
        'This book was started on 1999, so it cannot be finished before that',
      );
    });

    it('refuses a start after the finish of a read, naming both as given', async () => {
      const f = await finished(null, '1998-06');

      const refused = setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '1998-07' });

      await expect(refused).rejects.toThrow(StartAfterFinishError);
      await expect(refused).rejects.toThrow('finished on Jun 1998');
    });
  });

  describe('the future', () => {
    it('does not include this year or this month', async () => {
      const f = await finished(null, null);
      const now = await today();

      for (const dateRead of [now.slice(0, 4), now.slice(0, 7)]) {
        await expect(setReadingDates(db, f.familyId, f.entry.id, { dateRead })).resolves.toMatchObject({ dateRead });
      }
    });

    it('includes next year', async () => {
      const f = await finished(null, null);
      const nextYear = String(Number((await today()).slice(0, 4)) + 1);

      await expect(setReadingDates(db, f.familyId, f.entry.id, { dateRead: nextYear })).rejects.toThrow(
        DateInFutureError,
      );
    });
  });

  describe('a page that is out of date', () => {
    it.each([
      ['removing a read', (f: Shelved) => removeRead(db, f.familyId, f.entry.reads[0]!.id, f.entry.reads[0])],
      [
        'moving a book off Read',
        (f: Shelved) => addToShelf(db, f.familyId, f.kidId, f.bookId, 'to-read', 'today', f.entry.reads[0]),
      ],
    ])('is refused %s when only the precision has changed', async (_name, act) => {
      const f = await shelve('read', { dateRead: '1998-01' });
      await updateRead(db, f.familyId, f.entry.reads[0]!.id, { dateRead: '1998' });

      await expect(act(f)).rejects.toThrow(ReadConflictError);
    });
  });

  describe('undo', () => {
    it('of a move brings back partial dates', async () => {
      const f = await finished('1998', '1998-06');
      const before = await current(f);
      const after = await moveTo(f, 'to-read');

      expect(await undoMove(db, f.familyId, f.entry.id, before, after)).toEqual(before);
      expect(await storedReads(f)).toEqual([columns('1998-01-01', 'year', '1998-06-01', 'month')]);
    });

    it('of starting a book brings back a partial start', async () => {
      const f = await shelve('currently-reading');
      await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: '1998' });
      const before = await current(f);
      const after = await moveTo(f, 'to-read');

      expect(await undoMove(db, f.familyId, f.entry.id, before, after)).toEqual(before);
      expect(await storedEntry(f)).toEqual(columns('1998-01-01', 'year', null, null));
    });

    it('of a move is refused once a date’s precision has changed', async () => {
      const f = await finished(null, '1998-01-01');
      const before = await current(f);
      const after = (await readAgain(db, f.familyId, f.entry.id))!;
      await updateRead(db, f.familyId, after.reads[0]!.id, { dateRead: '1998' });

      await expect(undoMove(db, f.familyId, f.entry.id, before, after)).rejects.toThrow(ReadConflictError);
    });

    it('of a removal keeps partial dates', async () => {
      const f = await finished('1998', '1998-06');
      const before = await current(f);
      await removeEntry(db, f.familyId, f.entry.id);

      expect(await undoRemoval(db, f.familyId, f.kidId, f.bookId, f.entry.id)).toEqual(before);
    });
  });

  it('counts a read toward the goal of its year at every precision', async () => {
    const f = await finished(null, '1998');
    await addRead(db, f.familyId, f.entry.id, { dateRead: '1998-12' });
    await addRead(db, f.familyId, f.entry.id, { dateRead: '1998-12-31' });
    await setGoal(db, f.familyId, f.kidId, 1998, 5);

    expect((await getGoal(db, f.familyId, f.kidId, 1998))!.booksRead).toBe(3);
  });

  // As text from Z to A, which is how the web app sorts.
  it('lists reads latest first, the exact before the less exact', async () => {
    const dates = ['1998-01', '1997-12-31', '1998', null, '1998-06-14', '1999', '1998-01-01', '1998-06', '1998-12'];
    const f = await finished(null, dates[0]!);
    for (const dateRead of dates.slice(1)) await addRead(db, f.familyId, f.entry.id, { dateRead });

    const entry = await current(f);

    const expected = [
      ...dates
        .filter((date) => date !== null)
        .sort()
        .reverse(),
      null,
    ];
    expect(entry.reads.map((read) => read.dateRead)).toEqual(expected);
    expect(entry.dateRead).toBe('1999');
  });

  it('shows progress from the first day of a partial start', async () => {
    const f = await shelve('currently-reading');
    const year = (await today()).slice(0, 4);
    await setReadingDates(db, f.familyId, f.entry.id, { dateStarted: year });
    await logProgress(db, f.familyId, f.entry.id, { page: 9, source: 'web' });
    await db
      .updateTable('progress_events')
      .set({ at: new Date(`${year}-01-01T18:00:00Z`) })
      .where('shelf_entry_id', '=', f.entry.id)
      .execute();

    expect(await listProgressDays(db, f.familyId, f.entry.id)).toMatchObject([{ day: `${year}-01-01`, page: 9 }]);
  });
});
