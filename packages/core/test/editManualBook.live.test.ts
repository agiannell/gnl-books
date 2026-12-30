import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook, cacheHardcoverBook, editManualBook } from '../src/books/cache';
import type { Db } from '../src/db';
import { listProfiles } from '../src/profiles';
import { addToShelf, getBook, logProgress } from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('editing a book entered by hand (live)', () => {
  let db: Db;
  const familyIds: string[] = [];
  const bookIds: string[] = [];

  const newFamily = async () => {
    const family = await bootstrapFamily(db, {
      cognitoSub: `test-${randomUUID()}`,
      familyName: 'Test Family',
      parentName: 'Pat',
      pin: '4821',
    });
    familyIds.push(family.id);
    const [parent] = await listProfiles(db, family.id);
    return { familyId: family.id, readerId: parent!.id };
  };

  const track = (id: string) => (bookIds.push(id), id);
  const full = {
    title: 'Our Zine',
    subtitle: 'Issue one',
    authors: ['Sam'],
    pages: 40,
    releaseYear: 2020,
    publisher: 'Home',
    description: 'Drawings.',
    isbn13: '9780545581608',
    isbn10: '080442957X',
  };
  const newBook = async () => track(await addManualBook(db, full));

  let ours: Awaited<ReturnType<typeof newFamily>>;
  let theirs: Awaited<ReturnType<typeof newFamily>>;

  beforeAll(async () => {
    db = openLiveDatabase(4);
    ours = await newFamily();
    theirs = await newFamily();
  });

  afterAll(async () => {
    if (familyIds.length) {
      const profiles = db.selectFrom('profiles').select('id').where('family_id', 'in', familyIds);
      const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
      await db.deleteFrom('progress_events').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
      await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
      await db.deleteFrom('accounts').where('family_id', 'in', familyIds).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', familyIds).execute();
      await db.deleteFrom('families').where('id', 'in', familyIds).execute();
    }
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  });

  it('replaces the details, and stores null for each one emptied', async () => {
    const bookId = await newBook();
    await addToShelf(db, ours.familyId, ours.readerId, bookId, 'to-read');
    await expect(
      editManualBook(db, ours.familyId, bookId, { title: 'Our Magazine', authors: ['Sam', 'Ann'] }),
    ).resolves.toBe(true);
    expect(await getBook(db, bookId)).toMatchObject({
      title: 'Our Magazine',
      authors: ['Sam', 'Ann'],
      subtitle: null,
      pages: null,
      releaseYear: null,
      publisher: null,
      description: null,
    });
  });

  it('keeps an ISBN it is not given, and takes one it is', async () => {
    const bookId = await newBook();
    await addToShelf(db, ours.familyId, ours.readerId, bookId, 'to-read');
    await editManualBook(db, ours.familyId, bookId, { title: 'T', authors: ['A'] });
    expect(await getBook(db, bookId)).toMatchObject({ isbn13: '9780545581608', isbn10: '080442957X' });
    await editManualBook(db, ours.familyId, bookId, {
      title: 'T',
      authors: ['A'],
      isbn13: '9781338741070',
      isbn10: '1338741071',
    });
    expect(await getBook(db, bookId)).toMatchObject({ isbn13: '9781338741070', isbn10: '1338741071' });
  });

  it('leaves every shelf entry as it was, even with fewer pages than the reader’s page', async () => {
    const bookId = await newBook();
    const entry = (await addToShelf(db, ours.familyId, ours.readerId, bookId, 'currently-reading'))!;
    await logProgress(db, ours.familyId, entry.id, { page: 30, source: 'web' });
    const rows = () => db.selectFrom('shelf_entries').selectAll().where('book_id', '=', bookId).execute();
    const before = await rows();
    await editManualBook(db, ours.familyId, bookId, { ...full, pages: 10 });
    expect(await rows()).toEqual(before);
  });

  const refused = async (bookId: string) => {
    const before = await getBook(db, bookId);
    await expect(editManualBook(db, ours.familyId, bookId, { title: 'Taken', authors: ['X'] })).resolves.toBe(false);
    expect(await getBook(db, bookId)).toEqual(before);
  };

  it('refuses a catalog book on our shelf', async () => {
    const bookId = track(
      await cacheHardcoverBook(db, { sourceId: `test-${randomUUID()}`, title: 'Dog Man', authors: ['Dav'] }),
    );
    await addToShelf(db, ours.familyId, ours.readerId, bookId, 'to-read');
    await refused(bookId);
  });

  it('refuses a book on no shelf', async () => {
    await refused(await newBook());
  });

  it('refuses a book that another family has too', async () => {
    const bookId = await newBook();
    await addToShelf(db, ours.familyId, ours.readerId, bookId, 'to-read');
    await addToShelf(db, theirs.familyId, theirs.readerId, bookId, 'to-read');
    await refused(bookId);
  });

  it('answers false for a book that does not exist', async () => {
    await expect(editManualBook(db, ours.familyId, randomUUID(), full)).resolves.toBe(false);
  });
});
