import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import type { Db } from '../src/db';
import { ReadConflictError } from '../src/reads';
import { createProfile } from '../src/profiles';
import {
  addToShelf,
  finishEntry,
  listProgressDays,
  listShelf,
  logProgress,
  type MoveState,
  ProgressRejectedError,
  readAgain,
  type Shelf,
  type ShelfEntry,
  undoMove,
  UndoRejectedError,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

type Save = { page: number } | { percent: number } | { pagesRead: number };

describe.skipIf(!endpoint && !localUrl)('progress as a percentage (live)', () => {
  let db: Db;
  let familyId: string;
  let profileId: string;
  const bookIds: string[] = [];

  beforeAll(async () => {
    db = openLiveDatabase(4);
    familyId = (
      await bootstrapFamily(db, {
        cognitoSub: `test-${randomUUID()}`,
        familyName: 'Test Family',
        parentName: 'Pat',
        pin: '4821',
      })
    ).id;
    profileId = (await createProfile(db, familyId, { name: 'Sam' })).id;
  }, 60_000);

  afterAll(async () => {
    const profiles = db.selectFrom('profiles').select('id').where('family_id', '=', familyId);
    const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
    await db.deleteFrom('progress_events').where('shelf_entry_id', 'in', entryIds).execute();
    await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
    await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
    await db.deleteFrom('accounts').where('family_id', '=', familyId).execute();
    await db.deleteFrom('profiles').where('family_id', '=', familyId).execute();
    await db.deleteFrom('families').where('id', '=', familyId).execute();
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  }, 120_000);

  const newEntry = async (shelf: Shelf = 'currently-reading', pages: number | null = 300) => {
    const bookId = await addManualBook(db, { title: 'A Book', authors: ['Ann Lee'], ...(pages !== null && { pages }) });
    bookIds.push(bookId);
    return (await addToShelf(db, familyId, profileId, bookId, shelf))!;
  };

  const log = async (entry: ShelfEntry, save: Save) =>
    (await logProgress(db, familyId, entry.id, { ...save, source: 'web' }))!;

  const stored = (entry: ShelfEntry) =>
    db
      .selectFrom('shelf_entries')
      .select(['current_page', 'current_percent'])
      .where('id', '=', entry.id)
      .executeTakeFirst();

  const logged = (entry: ShelfEntry) =>
    db
      .selectFrom('progress_events')
      .select(['page', 'percent', 'pages_read'])
      .where('shelf_entry_id', '=', entry.id)
      .orderBy('at')
      .execute();

  const leaveBoth = (entry: ShelfEntry, page: number, percent: number) =>
    db
      .updateTable('shelf_entries')
      .set({ current_page: page, current_percent: percent })
      .where('id', '=', entry.id)
      .execute();

  const stateOf = ({ shelf, dateStarted, dateRead, currentPage, currentPercent, reads }: ShelfEntry): MoveState => ({
    shelf,
    dateStarted,
    dateRead,
    currentPage,
    currentPercent,
    reads,
  });

  it.each<[string, Save[], { current_page: number | null; current_percent: number | null }]>([
    ['a page', [{ page: 30 }], { current_page: 30, current_percent: null }],
    ['a percentage', [{ percent: 40 }], { current_page: null, current_percent: 40 }],
    ['a page then a percentage', [{ page: 30 }, { percent: 40 }], { current_page: null, current_percent: 40 }],
    ['a percentage then a page', [{ percent: 40 }, { page: 30 }], { current_page: 30, current_percent: null }],
    [
      'page, percentage, page',
      [{ page: 30 }, { percent: 40 }, { page: 50 }],
      { current_page: 50, current_percent: null },
    ],
    [
      'percentage, page, percentage',
      [{ percent: 40 }, { page: 30 }, { percent: 5 }],
      { current_page: null, current_percent: 5 },
    ],
  ])('keeps only the last thing entered after %s', async (_name, saves, expected) => {
    const entry = await newEntry();

    for (const save of saves) await log(entry, save);

    expect(await stored(entry)).toEqual(expected);
  });

  it('logs a percentage as given, and no pages read for it or for the page that follows', async () => {
    const entry = await newEntry();

    for (const save of [{ page: 30 }, { percent: 40 }, { page: 150 }, { page: 160 }]) await log(entry, save);

    expect(await logged(entry)).toEqual([
      { page: 30, percent: null, pages_read: 30 },
      { page: null, percent: 40, pages_read: null },
      { page: 150, percent: null, pages_read: null },
      { page: 160, percent: null, pages_read: 10 },
    ]);
  });

  it('refuses pages read after a percentage, and saves nothing', async () => {
    const entry = await newEntry();
    await log(entry, { percent: 40 });

    await expect(log(entry, { pagesRead: 5 })).rejects.toThrow(ProgressRejectedError);

    expect(await logged(entry)).toHaveLength(1);
  });

  it('takes a percentage for a book with no page count', async () => {
    const entry = await newEntry('currently-reading', null);

    expect((await log(entry, { percent: 40 })).currentPercent).toBe(40);
  });

  it('starts a book on To read', async () => {
    const entry = await newEntry('to-read');

    const after = await log(entry, { percent: 10 });

    expect(after).toMatchObject({ shelf: 'currently-reading', currentPercent: 10, dateStarted: expect.any(String) });
  });

  it('does not finish the book at 100', async () => {
    const entry = await newEntry();

    expect((await log(entry, { percent: 100 })).shelf).toBe('currently-reading');
  });

  it('refuses a finished book', async () => {
    const entry = await newEntry('read');

    await expect(log(entry, { percent: 40 })).rejects.toThrow(/already finished/);
  });

  it('shows the percentage on the shelf', async () => {
    const entry = await newEntry();
    await log(entry, { percent: 40 });

    const listed = (await listShelf(db, familyId, profileId)).find((one) => one.id === entry.id);

    expect(listed).toMatchObject({ currentPage: null, currentPercent: 40 });
  });

  it.each<[string, Save, { current_page: number | null; current_percent: number | null }]>([
    ['page 0 after a page', { page: 30 }, { current_page: 0, current_percent: null }],
    ['0 percent after a percentage', { percent: 40 }, { current_page: null, current_percent: 0 }],
  ])('starts a second read at %s', async (_name, save, expected) => {
    const entry = await newEntry();
    await log(entry, save);
    await finishEntry(db, familyId, entry.id);

    await readAgain(db, familyId, entry.id);

    expect(await stored(entry)).toEqual(expected);
  });

  describe('an entry with both', () => {
    it('counts as a page', async () => {
      const entry = await newEntry();
      await leaveBoth(entry, 30, 40);

      const listed = (await listShelf(db, familyId, profileId)).find((one) => one.id === entry.id);

      expect(listed).toMatchObject({ currentPage: 30, currentPercent: null });
    });

    it('is put right by pages read, counted from the page', async () => {
      const entry = await newEntry();
      await leaveBoth(entry, 30, 40);

      await log(entry, { pagesRead: 5 });

      expect(await stored(entry)).toEqual({ current_page: 35, current_percent: null });
    });

    it('starts a second read at page 0', async () => {
      const entry = await newEntry();
      await finishEntry(db, familyId, entry.id);
      await leaveBoth(entry, 30, 40);

      await readAgain(db, familyId, entry.id);

      expect(await stored(entry)).toEqual({ current_page: 0, current_percent: null });
    });
  });

  it('gives the last save of a day, whichever kind it was', async () => {
    const entry = await newEntry();

    await log(entry, { page: 30 });
    await log(entry, { percent: 40 });

    expect(await listProgressDays(db, familyId, entry.id)).toEqual([
      { day: expect.any(String), page: null, percent: 40 },
    ]);
  });

  describe('undoing a move', () => {
    const finishedAt40 = async () => {
      const entry = await newEntry();
      const reading = await log(entry, { percent: 40 });
      const read = (await finishEntry(db, familyId, entry.id))!;
      return { entry, before: stateOf(reading), after: stateOf(read) };
    };

    it('brings back the percentage that reading again replaced', async () => {
      const { entry, after: read } = await finishedAt40();
      const again = stateOf((await readAgain(db, familyId, entry.id))!);

      await undoMove(db, familyId, entry.id, read, again);

      expect(await stored(entry)).toEqual({ current_page: null, current_percent: 40 });
    });

    it('moves a book with a percentage back off Read', async () => {
      const { entry, before, after } = await finishedAt40();

      const undone = await undoMove(db, familyId, entry.id, before, after);

      expect(undone).toMatchObject({ shelf: 'currently-reading', currentPercent: 40 });
    });

    it('is a conflict when a page from before percentages leaves it out', async () => {
      const { entry, before, after } = await finishedAt40();

      const undo = undoMove(
        db,
        familyId,
        entry.id,
        { ...before, currentPercent: null },
        { ...after, currentPercent: null },
      );

      await expect(undo).rejects.toThrow(ReadConflictError);
    });

    it('refuses a state with both a page and a percentage', async () => {
      const { entry, before, after } = await finishedAt40();

      const undo = undoMove(db, familyId, entry.id, { ...before, currentPage: 30 }, after);

      await expect(undo).rejects.toThrow(UndoRejectedError);
    });
  });
});
