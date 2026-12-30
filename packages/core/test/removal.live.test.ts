import { randomUUID } from 'node:crypto';
import { sql, type KyselyPlugin, type QueryId, type RootOperationNode } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook, editManualBook } from '../src/books/cache';
import { exportGoodreadsCsv } from '../src/csv';
import type { Db } from '../src/db';
import { getGoal, setGoal } from '../src/goals';
import { createProfile, deleteProfile, MAX_PROFILES } from '../src/profiles';
import {
  addRead,
  addToShelf,
  DateInFutureError,
  EXPIRED_REMOVALS_BATCH,
  finishEntry,
  listCurrentReads,
  listProgressDays,
  listShelf,
  logProgress,
  rateEntry,
  readAgain,
  removeEntry,
  removeRead,
  reviewEntry,
  setReadingDates,
  stopReadingAgain,
  undoMove,
  undoRemoval,
  updateRead,
  type ShelfEntry,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

const ON_THE_SHELF_AGAIN = 'This book is on the shelf again, so there was nothing to put back';
const GONE = 'This book can no longer be put back';

describe.skipIf(!endpoint && !localUrl)('removing a book and putting it back (live)', () => {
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

  const newReader = async (familyId?: string) => {
    const family = familyId ?? (await createFamily());
    const kid = await createProfile(db, family, { name: 'Sam' });
    return { familyId: family, kidId: kid.id };
  };

  // For the tests that leave nothing expired behind, as the app takes only so many families.
  let shared: Promise<string> | undefined;
  let readers = 0;
  const sharedReader = async () => {
    if (readers % (MAX_PROFILES - 2) === 0) shared = createFamily();
    readers += 1;
    return newReader(await shared);
  };

  const newBook = async () => {
    const id = await addManualBook(db, { title: 'Test Book', authors: ['A'], pages: 120 });
    bookIds.push(id);
    return id;
  };

  async function shelved(reader?: Awaited<ReturnType<typeof newReader>>) {
    const f = reader ?? (await sharedReader());
    const bookId = await newBook();
    const { id } = (await addToShelf(db, f.familyId, f.kidId, bookId, 'read', { dateRead: '2025-03-10' }))!;
    await rateEntry(db, f.familyId, id, 4);
    await reviewEntry(db, f.familyId, id, 'Good');
    await readAgain(db, f.familyId, id);
    const entry = (await logProgress(db, f.familyId, id, { page: 30, source: 'web' }))!;
    return { ...f, bookId, entry };
  }
  type Shelved = Awaited<ReturnType<typeof shelved>>;

  const rowsOf = async (entryId: string) => ({
    entry: await db.selectFrom('shelf_entries').selectAll().where('id', '=', entryId).execute(),
    reads: await db.selectFrom('reads').selectAll().where('shelf_entry_id', '=', entryId).orderBy('id').execute(),
    events: await db
      .selectFrom('progress_events')
      .selectAll()
      .where('shelf_entry_id', '=', entryId)
      .orderBy('id')
      .execute(),
  });
  const NO_ROWS = { entry: [], reads: [], events: [] };

  const remove = (s: Shelved) => removeEntry(db, s.familyId, s.entry.id);
  const undo = (s: Shelved, on: Db = db) => undoRemoval(on, s.familyId, s.kidId, s.bookId, s.entry.id);

  const removedAgo = (entryId: string, ago: string) =>
    db
      .updateTable('shelf_entries')
      .set({ removed_at: sql<Date>`now() - ${ago}::interval` })
      .where('id', '=', entryId)
      .execute();

  const removeAnother = async ({ familyId, kidId }: { familyId: string; kidId: string }) => {
    const other = (await addToShelf(db, familyId, kidId, await newBook(), 'to-read'))!;
    expect(await removeEntry(db, familyId, other.id)).toBe(true);
    return other;
  };

  const interrupting = (matches: (node: RootOperationNode) => boolean, interrupt: () => Promise<unknown>) => {
    const matched = new WeakSet<QueryId>();
    let done = false;
    const plugin: KyselyPlugin = {
      transformQuery: ({ node, queryId }) => {
        if (matches(node)) matched.add(queryId);
        return node;
      },
      transformResult: async ({ result, queryId }) => {
        if (!done && matched.has(queryId)) {
          done = true;
          await interrupt();
        }
        return result;
      },
    };
    return db.withPlugin(plugin);
  };
  const selects = (table: string, column: string) => (node: RootOperationNode) =>
    node.kind === 'SelectQueryNode' &&
    JSON.stringify(node.from).includes(table) &&
    JSON.stringify(node.selections).includes(column);

  describe('a removed book', () => {
    const removed = async () => {
      const s = await shelved();
      expect(await remove(s)).toBe(true);
      return s;
    };

    it('is on no shelf', async () => {
      const s = await removed();
      expect(await listShelf(db, s.familyId, s.kidId)).toEqual([]);
      expect(await listShelf(db, s.familyId, s.kidId, 'currently-reading')).toEqual([]);
    });

    it('is not what the family is reading', async () => {
      const s = await removed();
      expect((await listCurrentReads(db, s.familyId)).filter((read) => read.profileId === s.kidId)).toEqual([]);
    });

    it('has no progress to show', async () => {
      const s = await shelved();
      expect(await listProgressDays(db, s.familyId, s.entry.id)).toHaveLength(1);
      await remove(s);
      expect(await listProgressDays(db, s.familyId, s.entry.id)).toEqual([]);
    });

    it('counts toward no goal, with a read or as a book on Read with none', async () => {
      const s = await shelved();
      const legacy = (await addToShelf(db, s.familyId, s.kidId, await newBook(), 'read', { dateRead: '2025-04-01' }))!;
      await db.deleteFrom('reads').where('shelf_entry_id', '=', legacy.id).execute();
      await setGoal(db, s.familyId, s.kidId, 2025, 5);
      expect((await getGoal(db, s.familyId, s.kidId, 2025))!.booksRead).toBe(2);

      await remove(s);
      await removeEntry(db, s.familyId, legacy.id);

      expect((await getGoal(db, s.familyId, s.kidId, 2025))!.booksRead).toBe(0);
    });

    it('is left out of the export', async () => {
      const s = await removed();
      expect((await exportGoodreadsCsv(db, s.familyId, s.kidId))!.trimEnd().split('\n')).toHaveLength(1);
    });

    const readOf = (s: Shelved) => s.entry.reads[0]!;
    const moveState = ({ shelf, dateStarted, dateRead, currentPage, currentPercent, reads }: ShelfEntry) => ({
      shelf,
      dateStarted,
      dateRead,
      currentPage,
      currentPercent,
      reads,
    });

    it.each<[string, (s: Shelved) => Promise<unknown>]>([
      ['a rating', (s) => rateEntry(db, s.familyId, s.entry.id, 1)],
      ['a review', (s) => reviewEntry(db, s.familyId, s.entry.id, 'Changed')],
      ['a page', (s) => logProgress(db, s.familyId, s.entry.id, { page: 60, source: 'web' })],
      ['a finish', (s) => finishEntry(db, s.familyId, s.entry.id)],
      ['new dates', (s) => setReadingDates(db, s.familyId, s.entry.id, { dateStarted: '2026-01-01' })],
      ['reading it again', (s) => readAgain(db, s.familyId, s.entry.id)],
      ['stopping reading it again', (s) => stopReadingAgain(db, s.familyId, s.entry.id)],
      ['a past read', (s) => addRead(db, s.familyId, s.entry.id, {})],
      ['a changed read', (s) => updateRead(db, s.familyId, readOf(s).id, { dateRead: '2024-01-01' })],
      ['a removed read', (s) => removeRead(db, s.familyId, readOf(s).id)],
      [
        'an undone move',
        (s) =>
          undoMove(
            db,
            s.familyId,
            s.entry.id,
            { ...moveState(s.entry), shelf: 'read', dateRead: readOf(s).dateRead },
            moveState(s.entry),
          ),
      ],
    ])('refuses %s, as a missing book does', async (_name, change) => {
      const s = await removed();
      const before = await rowsOf(s.entry.id);
      expect(await change(s)).toBeUndefined();
      expect(await rowsOf(s.entry.id)).toEqual(before);
    });

    it('gives its own family no right to edit a book entered by hand', async () => {
      const s = await removed();
      expect(await editManualBook(db, s.familyId, s.bookId, { title: 'Changed', authors: ['A'] })).toBe(false);
    });

    it('still keeps another family from editing that book', async () => {
      const s = await removed();
      const other = await sharedReader();
      const theirs = await newReader();
      await addToShelf(db, theirs.familyId, theirs.kidId, s.bookId, 'to-read');
      expect(other.familyId).not.toBe(theirs.familyId);
      expect(await editManualBook(db, theirs.familyId, s.bookId, { title: 'Changed', authors: ['A'] })).toBe(false);
    });
  });

  describe('undoing', () => {
    it('brings back the entry, its reads and its progress log exactly', async () => {
      const s = await shelved();
      await addToShelf(db, s.familyId, s.kidId, await newBook(), 'currently-reading');
      const rows = await rowsOf(s.entry.id);
      const shelves = await listShelf(db, s.familyId, s.kidId);
      await remove(s);

      expect(await undo(s)).toEqual(shelves.find((entry) => entry.id === s.entry.id));

      expect(await rowsOf(s.entry.id)).toEqual(rows);
      expect(await listShelf(db, s.familyId, s.kidId)).toEqual(shelves);
    });

    it('brings back a percentage and its log', async () => {
      const s = await shelved();
      await logProgress(db, s.familyId, s.entry.id, { percent: 40, source: 'web' });
      const rows = await rowsOf(s.entry.id);
      const days = await listProgressDays(db, s.familyId, s.entry.id);
      expect(days).toMatchObject([{ page: null, percent: 40 }]);
      await remove(s);

      expect(await undo(s)).toMatchObject({ currentPage: null, currentPercent: 40 });

      expect(await rowsOf(s.entry.id)).toEqual(rows);
      expect(await listProgressDays(db, s.familyId, s.entry.id)).toEqual(days);
    });

    it('returns the book as it is the second time', async () => {
      const s = await shelved();
      await remove(s);
      const first = await undo(s);
      expect(await undo(s)).toEqual(first);
    });

    it('accepts the ids in capitals', async () => {
      const s = await shelved();
      await remove(s);
      const entry = await undoRemoval(db, s.familyId, s.kidId, s.bookId, s.entry.id.toUpperCase());
      expect(entry.id).toBe(s.entry.id);
    });

    it('works just within a day', async () => {
      const s = await shelved();
      await remove(s);
      await removedAgo(s.entry.id, '23 hours 59 minutes');
      expect((await undo(s)).id).toBe(s.entry.id);
    });

    it('is refused after a day, and the book stays removed', async () => {
      const s = await shelved(await newReader());
      await remove(s);
      await removedAgo(s.entry.id, '24 hours 1 minute');
      await expect(undo(s)).rejects.toThrow(GONE);
      expect(await listShelf(db, s.familyId, s.kidId)).toEqual([]);
    });

    it('is refused for anyone but the reader who had it, and changes nothing', async () => {
      const s = await shelved();
      const sibling = await newReader(s.familyId);
      const stranger = await newReader();
      await remove(s);
      const before = await rowsOf(s.entry.id);

      for (const [familyId, kidId, bookId, entryId] of [
        [stranger.familyId, s.kidId, s.bookId, s.entry.id],
        [stranger.familyId, stranger.kidId, s.bookId, s.entry.id],
        [s.familyId, sibling.kidId, s.bookId, s.entry.id],
        [s.familyId, s.kidId, await newBook(), s.entry.id],
        [s.familyId, s.kidId, s.bookId, randomUUID()],
        [s.familyId, s.kidId, s.bookId, 'abc'],
        [s.familyId, 'abc', s.bookId, s.entry.id],
      ] as const) {
        await expect(undoRemoval(db, familyId, kidId, bookId, entryId)).rejects.toThrow(GONE);
      }

      expect(await rowsOf(s.entry.id)).toEqual(before);
    });

    it('is not restarted or made longer by removing again', async () => {
      const s = await shelved();
      await remove(s);
      await removedAgo(s.entry.id, '2 hours');
      const before = await rowsOf(s.entry.id);
      expect(await remove(s)).toBe(false);
      expect(await rowsOf(s.entry.id)).toEqual(before);
    });
  });

  describe('adding the book again', () => {
    it('starts fresh, and deletes the removed entry for good', async () => {
      const s = await shelved();
      await remove(s);

      const again = (await addToShelf(db, s.familyId, s.kidId, s.bookId, 'to-read'))!;

      expect(again).toMatchObject({ shelf: 'to-read', rating: null, review: null, currentPage: null, reads: [] });
      expect(again.id).not.toBe(s.entry.id);
      expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
    });

    it('leaves nothing for an undo to put back', async () => {
      const s = await shelved();
      await remove(s);
      await addToShelf(db, s.familyId, s.kidId, s.bookId, 'to-read');
      await expect(undo(s)).rejects.toThrow(ON_THE_SHELF_AGAIN);
    });

    it('leaves the first removal gone once the new entry is removed too', async () => {
      const s = await shelved();
      await remove(s);
      const again = (await addToShelf(db, s.familyId, s.kidId, s.bookId, 'to-read'))!;
      await removeEntry(db, s.familyId, again.id);
      await expect(undo(s)).rejects.toThrow(GONE);
    });

    it.each<[string, (s: Shelved) => Promise<unknown>]>([
      ['an unknown reader', (s) => addToShelf(db, s.familyId, randomUUID(), s.bookId, 'to-read')],
      ['an unknown book', (s) => addToShelf(db, s.familyId, s.kidId, randomUUID(), 'to-read')],
      ['another family', async (s) => addToShelf(db, (await newReader()).familyId, s.kidId, s.bookId, 'to-read')],
    ])('deletes nothing when it is refused for %s', async (_name, add) => {
      const s = await shelved();
      await remove(s);
      const before = await rowsOf(s.entry.id);
      expect(await add(s)).toBeUndefined();
      expect(await rowsOf(s.entry.id)).toEqual(before);
    });

    it('deletes nothing when it is refused for a finish date in the future', async () => {
      const s = await shelved();
      await remove(s);
      const before = await rowsOf(s.entry.id);
      const add = addToShelf(db, s.familyId, s.kidId, s.bookId, 'read', { dateRead: '2999-01-01' });
      await expect(add).rejects.toBeInstanceOf(DateInFutureError);
      expect(await rowsOf(s.entry.id)).toEqual(before);
    });

    it('starts fresh when the book is removed while it is being added', async () => {
      const s = await shelved();
      const removingMidway = interrupting(selects('shelf_entries', 'removed_at'), () => remove(s));

      const added = (await addToShelf(removingMidway, s.familyId, s.kidId, s.bookId, 'currently-reading'))!;

      expect(added).toMatchObject({ shelf: 'currently-reading', rating: null, reads: [] });
      expect(added.id).not.toBe(s.entry.id);
      expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
    });

    it('moves the book, deleting nothing, when it is put back while it is being added', async () => {
      const s = await shelved();
      await remove(s);
      const undoingMidway = interrupting(selects('shelf_entries', 'removed_at'), () => undo(s));

      const added = (await addToShelf(undoingMidway, s.familyId, s.kidId, s.bookId, 'to-read'))!;

      expect(added).toMatchObject({ id: s.entry.id, shelf: 'to-read', rating: 4, readCount: 1 });
      expect((await rowsOf(s.entry.id)).events).toHaveLength(1);
    });

    it('cannot be undone once it has started deleting', async () => {
      const s = await shelved();
      await remove(s);
      let refused: unknown;
      const undoingMidway = interrupting(selects('progress_events', 'id'), async () => {
        refused = await undo(s).catch((error: unknown) => error);
      });

      await addToShelf(undoingMidway, s.familyId, s.kidId, s.bookId, 'to-read');

      expect(refused).toMatchObject({ message: GONE });
      expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
    });

    it('gives either the whole book back or a fresh one when it races an undo', async () => {
      for (let round = 0; round < 8; round++) {
        const s = await shelved();
        await remove(s);
        const [undone, added] = await Promise.allSettled([
          undo(s),
          addToShelf(db, s.familyId, s.kidId, s.bookId, 'currently-reading'),
        ]);
        expect(added.status).toBe('fulfilled');
        const [entry] = await listShelf(db, s.familyId, s.kidId);
        if (entry!.id === s.entry.id) expect(entry).toMatchObject({ rating: 4, readCount: 1, currentPage: 30 });
        else {
          expect(undone.status).toBe('rejected');
          expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
        }
      }
    }, 60_000);
  });

  describe('deleting for good', () => {
    const expired = async (s: Shelved) => {
      await remove(s);
      await removedAgo(s.entry.id, '25 hours');
    };

    it('deletes the family’s entries removed over a day ago, with their children, at its next removal', async () => {
      const s = await shelved(await newReader());
      const sibling = await shelved(await newReader(s.familyId));
      await expired(s);
      await expired(sibling);

      await removeAnother(s);

      expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
      expect(await rowsOf(sibling.entry.id)).toEqual(NO_ROWS);
    });

    it('leaves one removed within the day, and another family’s', async () => {
      const s = await shelved(await newReader());
      const theirs = await shelved(await newReader());
      await remove(s);
      await removedAgo(s.entry.id, '23 hours');
      await expired(theirs);

      await removeAnother(s);

      expect((await rowsOf(s.entry.id)).reads).toHaveLength(1);
      expect((await rowsOf(theirs.entry.id)).reads).toHaveLength(1);
    });

    it('leaves one that was put back and removed again while it was being collected', async () => {
      const s = await shelved(await newReader());
      await expired(s);
      const other = (await addToShelf(db, s.familyId, s.kidId, await newBook(), 'to-read'))!;
      // As an undo and a new removal would leave it, right after it was found to be expired.
      const removedAnew = interrupting(
        (node) => selects('shelf_entries', 'id')(node) && 'limit' in node,
        () => removedAgo(s.entry.id, '1 minute'),
      );

      await removeEntry(removedAnew, s.familyId, other.id);

      expect((await undo(s)).id).toBe(s.entry.id);
      expect((await rowsOf(s.entry.id)).events).toHaveLength(1);
    });

    it('collects only so many in one removal', async () => {
      const s = await newReader();
      const books = Array.from({ length: EXPIRED_REMOVALS_BATCH + 1 }, () => ({
        id: randomUUID(),
        source: 'manual' as const,
        title: 'Test Book',
        authors: JSON.stringify(['A']),
      }));
      bookIds.push(...books.map((book) => book.id));
      await db.insertInto('books').values(books).execute();
      await db
        .insertInto('shelf_entries')
        .values(
          books.map((book) => ({
            id: randomUUID(),
            profile_id: s.kidId,
            book_id: book.id,
            shelf: 'to-read' as const,
            removed_at: sql<Date>`now() - interval '2 days'`,
          })),
        )
        .execute();
      const left = async () =>
        (await db.selectFrom('shelf_entries').select('id').where('profile_id', '=', s.kidId).execute()).length;

      await removeAnother(s);
      // One over the batch, and the one just removed.
      expect(await left()).toBe(2);
    });

    it('never puts a book back without its children when an undo races it', async () => {
      for (let round = 0; round < 8; round++) {
        const s = await shelved();
        const other = (await addToShelf(db, s.familyId, s.kidId, await newBook(), 'to-read'))!;
        await remove(s);
        // Expires while the two are under way.
        await removedAgo(s.entry.id, `${24 * 60 * 60 * 1000 - round * 4} milliseconds`);

        const [undone] = await Promise.allSettled([undo(s), removeEntry(db, s.familyId, other.id)]);

        const rows = await rowsOf(s.entry.id);
        if (undone.status === 'fulfilled') expect([rows.reads.length, rows.events.length]).toEqual([1, 1]);
        else expect(await listShelf(db, s.familyId, s.kidId)).toEqual([]);
      }
    }, 60_000);

    it('takes a reader’s removed books with the reader, at once', async () => {
      const s = await shelved();
      await remove(s);
      expect(await deleteProfile(db, s.familyId, s.kidId)).toBe(true);
      expect(await rowsOf(s.entry.id)).toEqual(NO_ROWS);
      await expect(undo(s)).rejects.toThrow(GONE);
    });
  });
});
