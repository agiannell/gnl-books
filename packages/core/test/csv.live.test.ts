import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import { EXPORT_LIMITS, exportGoodreadsCsv, ExportTooLargeError, toGoodreadsCsv } from '../src/csv';
import type { Db } from '../src/db';
import { createProfile } from '../src/profiles';
import {
  addToShelf,
  countShelf,
  finishEntry,
  listShelf,
  listShelfPart,
  rateEntry,
  readAgain,
  removeEntry,
  reviewEntry,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('Goodreads CSV export (live)', () => {
  let db: Db;
  const families: string[] = [];
  const bookIds: string[] = [];

  const newFamily = async () => {
    const family = await bootstrapFamily(db, {
      cognitoSub: `test-${randomUUID()}`,
      familyName: 'Test Family',
      parentName: 'Pat',
      pin: '4821',
    });
    families.push(family.id);
    const kid = await createProfile(db, family.id, { name: 'Sam' });
    return { familyId: family.id, kidId: kid.id };
  };

  beforeAll(() => {
    db = openLiveDatabase(4);
  });

  afterAll(async () => {
    // Children first. One statement per table for all the test families.
    if (families.length) {
      const profiles = db.selectFrom('profiles').select('id').where('family_id', 'in', families);
      const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
      await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('accounts').where('family_id', 'in', families).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', families).execute();
      await db.deleteFrom('families').where('id', 'in', families).execute();
    }
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  }, 120_000);

  it('exports what is really stored: dates from date columns, quoting, and the shelf in both columns', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await addManualBook(db, {
      title: 'Test Book, "Quoted"',
      authors: ['Ann Lee', 'Bo Chan'],
      pages: 80,
      isbn13: '9780306406157',
    });
    const toReadId = await addManualBook(db, { title: 'Test Book Two', authors: ['A'] });
    bookIds.push(bookId, toReadId);
    const done = (await addToShelf(db, familyId, kidId, bookId, 'to-read'))!;
    await rateEntry(db, familyId, done.id, 5);
    await reviewEntry(db, familyId, done.id, 'Great,\nreally "great"');
    await finishEntry(db, familyId, done.id, { dateRead: '2026-01-15' });
    await addToShelf(db, familyId, kidId, toReadId, 'to-read');

    const csv = (await exportGoodreadsCsv(db, familyId, kidId))!;
    const lines = csv.split('\n');
    expect(lines[0]).toMatch(/^Book Id,Title,Author,/);
    expect(csv).toContain('"Test Book, ""Quoted"""');
    expect(csv).toContain('"Great,\nreally ""great"""');
    expect(csv).toMatch(/,2026\/01\/15,\d{4}\/\d{2}\/\d{2},read,/);
    expect(csv).toContain(',Ann Lee,"Lee, Ann",Bo Chan,');
    expect(csv).toContain('9780306406157');
    // The unfinished book: shelf in both columns, unrated, no read date.
    const unfinished = lines.find((l) => l.includes('Test Book Two'))!;
    expect(unfinished).toMatch(/^,Test Book Two,A,A,,,,0,.*,,\d{4}\/\d{2}\/\d{2},to-read,,to-read,/);
  });

  it('counts every read, with the latest finish date', async () => {
    const { familyId, kidId } = await newFamily();
    const bookId = await addManualBook(db, { title: 'Read Twice', authors: ['A'] });
    bookIds.push(bookId);
    const entry = (await addToShelf(db, familyId, kidId, bookId, 'read', { dateRead: '2025-02-03' }))!;
    await readAgain(db, familyId, entry.id);
    await finishEntry(db, familyId, entry.id);
    const row = (await exportGoodreadsCsv(db, familyId, kidId))!.split('\n')[1]!.split(',');
    expect(row.at(-2)).toBe('2');
    expect(row).not.toContain('2025/02/03');
  });

  it('is just the header for a profile with an empty shelf', async () => {
    const { familyId, kidId } = await newFamily();
    const csv = (await exportGoodreadsCsv(db, familyId, kidId))!;
    expect(csv.trimEnd().split('\n')).toHaveLength(1);
  });

  const addBooks = async (familyId: string, kidId: string, count: number) => {
    const entries = [];
    for (let n = 1; n <= count; n++) {
      const bookId = await addManualBook(db, { title: `Part Book ${n}`, authors: ['A'] });
      bookIds.push(bookId);
      entries.push((await addToShelf(db, familyId, kidId, bookId, 'to-read'))!);
    }
    return entries;
  };

  const readParts = async (familyId: string, kidId: string, size: number, after: string | null = null) => {
    const parts: string[][] = [];
    do {
      const part = await listShelfPart(db, familyId, kidId, { size, after });
      parts.push(part.entries.map((entry) => entry.id));
      after = part.next;
    } while (after !== null);
    return parts;
  };

  it.each([
    { books: 4, sizes: [2, 2, 0] },
    { books: 5, sizes: [2, 2, 1] },
  ])('reads $books entries as parts of $sizes, each entry once', async ({ books, sizes }) => {
    const { familyId, kidId } = await newFamily();
    const added = await addBooks(familyId, kidId, books);
    const parts = await readParts(familyId, kidId, 2);
    expect(parts.map((part) => part.length)).toEqual(sizes);
    expect(parts.flat().sort()).toEqual(added.map((entry) => entry.id).sort());
  });

  it('has an entry edited and moved between two parts exactly once', async () => {
    const { familyId, kidId } = await newFamily();
    const added = await addBooks(familyId, kidId, 4);
    const first = await listShelfPart(db, familyId, kidId, { size: 2, after: null });
    const loaded = first.entries.map((entry) => entry.id);
    const waiting = added.find((entry) => !loaded.includes(entry.id))!;
    for (const id of [loaded[0]!, waiting.id]) {
      await reviewEntry(db, familyId, id, 'Edited');
      await finishEntry(db, familyId, id);
    }

    const rest = await readParts(familyId, kidId, 2, first.next);
    expect([...loaded, ...rest.flat()].sort()).toEqual(added.map((entry) => entry.id).sort());
  });

  it('gives a mixed shelf the same file in small parts as from the whole shelf at once', async () => {
    const { familyId, kidId } = await newFamily();
    const [reread, finished, removed] = await addBooks(familyId, kidId, 5);
    await finishEntry(db, familyId, reread!.id, { dateRead: '2025-02-03' });
    await readAgain(db, familyId, reread!.id);
    await finishEntry(db, familyId, finished!.id, { dateRead: '2026-01' });
    await rateEntry(db, familyId, finished!.id, 3);
    await removeEntry(db, familyId, removed!.id);

    const csv = await exportGoodreadsCsv(db, familyId, kidId, { ...EXPORT_LIMITS, partSize: 2 });
    expect(csv).toBe(toGoodreadsCsv(await listShelf(db, familyId, kidId)));
    expect(csv!.trimEnd().split('\n')).toHaveLength(5);
  });

  it('exports a shelf exactly at the book limit, not counting removed books, and refuses one more', async () => {
    const { familyId, kidId } = await newFamily();
    const [removed] = await addBooks(familyId, kidId, 4);
    await removeEntry(db, familyId, removed!.id);
    const csv = await exportGoodreadsCsv(db, familyId, kidId, { ...EXPORT_LIMITS, books: 3 });
    expect(csv!.trimEnd().split('\n')).toHaveLength(4);
    await expect(exportGoodreadsCsv(db, familyId, kidId, { ...EXPORT_LIMITS, books: 2 })).rejects.toThrow(
      ExportTooLargeError,
    );
  });

  it('limits the file by its bytes as sent, escaped twice, not by its length', async () => {
    const { familyId, kidId } = await newFamily();
    for (const entry of await addBooks(familyId, kidId, 2)) {
      await reviewEntry(db, familyId, entry.id, 'Ünï "quoted" \\ 📚\n'.repeat(50));
    }
    const csv = (await exportGoodreadsCsv(db, familyId, kidId))!;
    const answer = JSON.stringify({ body: JSON.stringify(csv) });
    const sent = Buffer.byteLength(answer) - Buffer.byteLength(JSON.stringify({ body: JSON.stringify('') }));
    expect(sent).toBeGreaterThan(Buffer.byteLength(csv));

    const limits = { ...EXPORT_LIMITS, partSize: 1 };
    await expect(exportGoodreadsCsv(db, familyId, kidId, { ...limits, answerBytes: sent })).resolves.toBe(csv);
    await expect(exportGoodreadsCsv(db, familyId, kidId, { ...limits, answerBytes: sent - 1 })).rejects.toThrow(
      'too long to fit',
    );
  });

  it('reads and counts nothing for another family’s reader or a malformed id', async () => {
    const a = await newFamily();
    const b = await newFamily();
    await addBooks(a.familyId, a.kidId, 1);
    for (const [familyId, profileId] of [
      [b.familyId, a.kidId],
      [a.familyId, 'nope'],
    ] as const) {
      expect(await countShelf(db, familyId, profileId)).toBe(0);
      expect(await listShelfPart(db, familyId, profileId, { size: 2, after: null })).toEqual({
        entries: [],
        next: null,
      });
    }
  });

  it('is undefined for a profile in another family, a missing one, and a malformed id', async () => {
    const a = await newFamily();
    const b = await newFamily();
    expect(await exportGoodreadsCsv(db, b.familyId, a.kidId)).toBeUndefined();
    expect(await exportGoodreadsCsv(db, a.familyId, randomUUID())).toBeUndefined();
    expect(await exportGoodreadsCsv(db, a.familyId, 'nope')).toBeUndefined();
  });
});
