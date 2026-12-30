import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { addManualBook } from '../src/books/cache';
import type { Db } from '../src/db';
import { setFamilyTimezone } from '../src/families';
import { createProfile } from '../src/profiles';
import {
  addRead,
  addToShelf,
  listProgressDays,
  logProgress,
  PROGRESS_DAYS,
  readAgain,
  setReadingDates,
} from '../src/shelf';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('progress by day (live)', () => {
  let db: Db;
  let familyId: string;
  let otherFamilyId: string;
  let profileId: string;
  const bookIds: string[] = [];

  const createFamily = async () =>
    (
      await bootstrapFamily(db, {
        cognitoSub: `test-${randomUUID()}`,
        familyName: 'Test Family',
        parentName: 'Pat',
        pin: '4821',
      })
    ).id;

  beforeAll(async () => {
    db = openLiveDatabase(4);
    familyId = await createFamily();
    otherFamilyId = await createFamily();
    await setFamilyTimezone(db, familyId, 'Pacific/Auckland');
    profileId = (await createProfile(db, familyId, { name: 'Sam' })).id;
  }, 60_000);

  afterAll(async () => {
    const families = [familyId, otherFamilyId];
    const profiles = db.selectFrom('profiles').select('id').where('family_id', 'in', families);
    const entryIds = db.selectFrom('shelf_entries').select('id').where('profile_id', 'in', profiles);
    await db.deleteFrom('progress_events').where('shelf_entry_id', 'in', entryIds).execute();
    await db.deleteFrom('reads').where('shelf_entry_id', 'in', entryIds).execute();
    await db.deleteFrom('shelf_entries').where('profile_id', 'in', profiles).execute();
    await db.deleteFrom('accounts').where('family_id', 'in', families).execute();
    await db.deleteFrom('profiles').where('family_id', 'in', families).execute();
    await db.deleteFrom('families').where('id', 'in', families).execute();
    if (bookIds.length) await db.deleteFrom('books').where('id', 'in', bookIds).execute();
    await db.destroy();
  }, 120_000);

  const newEntry = async () => {
    const bookId = await addManualBook(db, { title: 'A Book', authors: ['Ann Lee'] });
    bookIds.push(bookId);
    return (await addToShelf(db, familyId, profileId, bookId, 'currently-reading'))!;
  };

  const startedOn = async (dateStarted: string | null) => {
    const entry = await newEntry();
    await setReadingDates(db, familyId, entry.id, { dateStarted });
    return entry.id;
  };

  const logAt = (entryId: string, at: string, page: number) =>
    db
      .insertInto('progress_events')
      .values({ id: randomUUID(), shelf_entry_id: entryId, page, pages_read: 0, source: 'web', at: new Date(at) })
      .execute();

  const list = (entryId: string) => listProgressDays(db, familyId, entryId);

  it('dates each save in the family’s zone', async () => {
    const id = await startedOn('2026-03-01');
    // Ten minutes either side of midnight in Auckland (UTC+13).
    await logAt(id, '2026-03-04T10:50:00Z', 10);
    await logAt(id, '2026-03-04T11:10:00Z', 20);

    expect(await list(id)).toEqual([
      { day: '2026-03-05', page: 20, percent: null },
      { day: '2026-03-04', page: 10, percent: null },
    ]);
  });

  it('shows the last page saved on a day, also when it is the lower one', async () => {
    const id = await startedOn('2026-03-01');
    await logAt(id, '2026-03-04T01:00:00Z', 90);
    await logAt(id, '2026-03-04T02:00:00Z', 40);

    expect(await list(id)).toEqual([{ day: '2026-03-04', page: 40, percent: null }]);
  });

  it(`lists only the latest ${PROGRESS_DAYS} days`, async () => {
    const id = await startedOn('2026-03-01');
    for (let date = 1; date <= PROGRESS_DAYS + 2; date++) {
      await logAt(id, `2026-03-${String(date).padStart(2, '0')}T00:00:00Z`, date);
    }

    const days = await list(id);
    expect(days.map(({ page }) => page)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('includes the start date and nothing before it', async () => {
    const id = await startedOn('2026-03-05');
    await logAt(id, '2026-03-04T00:00:00Z', 10);
    await logAt(id, '2026-03-05T00:00:00Z', 20);

    expect(await list(id)).toEqual([{ day: '2026-03-05', page: 20, percent: null }]);
  });

  it('includes everything with no start date and no earlier read', async () => {
    const id = await startedOn(null);
    await logAt(id, '2020-01-01T00:00:00Z', 10);

    expect(await list(id)).toEqual([{ day: '2020-01-01', page: 10, percent: null }]);
  });

  it('starts after the latest finished read when there is no start date', async () => {
    const id = await startedOn(null);
    await addRead(db, familyId, id, { dateRead: '2025-02-01' });
    await addRead(db, familyId, id, { dateRead: '2026-03-04' });
    await addRead(db, familyId, id, {});
    await logAt(id, '2026-03-04T00:00:00Z', 300);
    await logAt(id, '2026-03-05T00:00:00Z', 20);

    expect(await list(id)).toEqual([{ day: '2026-03-05', page: 20, percent: null }]);
  });

  it('leaves out the earlier read once a book is read again', async () => {
    const id = (await newEntry()).id;
    await logAt(id, '2026-03-04T00:00:00Z', 300);
    await db
      .updateTable('shelf_entries')
      .set({ shelf: 'read', date_started: '2026-03-01' })
      .where('id', '=', id)
      .execute();
    await readAgain(db, familyId, id);
    await logProgress(db, familyId, id, { page: 12, source: 'web' });

    expect((await list(id)).map(({ page }) => page)).toEqual([12]);
  });

  it('is empty for a book that is not being read', async () => {
    const id = await startedOn('2026-03-01');
    await logAt(id, '2026-03-04T00:00:00Z', 10);
    await db.updateTable('shelf_entries').set({ shelf: 'to-read' }).where('id', '=', id).execute();

    expect(await list(id)).toEqual([]);
  });

  it('answers alike for another family’s entry, an unknown one and a malformed id', async () => {
    const id = await startedOn('2026-03-01');
    await logAt(id, '2026-03-04T00:00:00Z', 10);

    expect(await listProgressDays(db, otherFamilyId, id)).toEqual([]);
    expect(await list(randomUUID())).toEqual([]);
    expect(await list('not-an-id')).toEqual([]);
  });
});
