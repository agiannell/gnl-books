import type { Db } from '@gnl-books/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDemoApi } from '../src/api';
import { createDemoDatabase } from '../src/database';
import { FAMILY_ID, JOIN_REQUEST, READERS } from '../src/family';
import { DEMO_PEOPLE, DEMO_PIN, type DemoPersonName } from '../src/people';
import { seedDemoFamily } from '../src/seed';

let db: Db;
let api: ReturnType<typeof createDemoApi>;

beforeAll(async () => {
  db = await createDemoDatabase();
  await seedDemoFamily(db);
  api = createDemoApi(db);
});
afterAll(() => db.destroy());

async function ask(query: string, options: { as?: DemoPersonName; parentToken?: string } = {}): Promise<any> {
  const { token } = DEMO_PEOPLE[options.as ?? 'parent'];
  const response = await api.server.executeOperation(
    { query },
    { contextValue: await api.context(`Bearer ${token}`, options.parentToken) },
  );
  if (response.body.kind !== 'single') throw new Error('Expected a single result');
  const { data, errors } = response.body.singleResult;
  if (errors) throw new Error(errors.map((e) => e.message).join('; '));
  return data;
}

const unlock = async (): Promise<string> =>
  (await ask(`mutation { unlockParent(pin: "${DEMO_PIN}") { token } }`)).unlockParent.token;

describe('the seeded family', () => {
  it('has its readers, oldest first', async () => {
    const { family } = await ask('{ family { profiles { name isParent } } }');

    expect(family.profiles).toEqual([
      { name: 'Robin', isParent: true },
      { name: 'Sam', isParent: true },
      { name: 'Juniper', isParent: false },
      { name: 'Pip', isParent: false },
    ]);
  });

  it('has books on every shelf, one in progress and one read with no finish date', async () => {
    const { profile } = await ask(`{ profile(id: "${READERS.juniper.id}") { shelf { shelf currentPage dateRead } } }`);

    expect(new Set(profile.shelf.map((e: any) => e.shelf))).toEqual(new Set(['TO_READ', 'CURRENTLY_READING', 'READ']));
    expect(profile.shelf).toContainEqual({ shelf: 'CURRENTLY_READING', currentPage: 87, dateRead: null });
    expect(profile.shelf).toContainEqual({ shelf: 'READ', currentPage: null, dateRead: null });
  });

  it('logs the progress behind the book in progress', async () => {
    const logged = await db
      .selectFrom('progress_events as p')
      .innerJoin('shelf_entries as e', 'e.id', 'p.shelf_entry_id')
      .select(['p.page', 'p.pages_read', 'p.source', 'e.current_page'])
      .where('e.profile_id', '=', READERS.juniper.id)
      .orderBy('p.at')
      .execute();

    expect(logged.map((save) => save.page)).toEqual([14, 33, 52, 70, 87]);
    expect(logged.at(-1)).toEqual({ page: 87, pages_read: 17, source: 'web', current_page: 87 });
  });

  it('has a book in progress with entries on several days', async () => {
    const { profile } = await ask(`{ profile(id: "${READERS.juniper.id}") { shelf { id shelf } } }`);
    const reading = profile.shelf.find((e: any) => e.shelf === 'CURRENTLY_READING');

    const { readingProgress } = await ask(`{ readingProgress(shelfEntryId: "${reading.id}") { day page } }`);

    expect(readingProgress.map((d: any) => d.page)).toEqual([87, 70, 52, 33, 14]);
    expect(new Set(readingProgress.map((d: any) => d.day)).size).toBe(5);
  });

  it('has a book with a percentage, and its history', async () => {
    const { profile } = await ask(`{ profile(id: "${READERS.robin.id}") { shelf { id currentPage currentPercent } } }`);
    const reading = profile.shelf.find((e: any) => e.currentPercent !== null);

    const { readingProgress } = await ask(`{ readingProgress(shelfEntryId: "${reading.id}") { page percent } }`);

    expect(reading).toMatchObject({ currentPage: null, currentPercent: 40 });
    expect(readingProgress).toEqual([{ page: null, percent: 40 }]);
  });

  it('has a reader with no books', async () => {
    const { profile } = await ask(`{ profile(id: "${READERS.sam.id}") { shelf { id } } }`);

    expect(profile.shelf).toEqual([]);
  });

  it('counts this year’s books towards the goals it sets', async () => {
    const { family } = await ask('{ family { profiles { name goal { target booksRead } } } }');

    expect(family.profiles.map((p: any) => p.goal)).toEqual([
      { target: 20, booksRead: 1 },
      null,
      null,
      { target: 12, booksRead: 2 },
    ]);
  });

  it('has one join request waiting for a parent', async () => {
    const parentToken = await unlock();

    const { family } = await ask('{ family { joinRequests { id email } } }', { parentToken });

    expect(family.joinRequests).toEqual([{ id: JOIN_REQUEST.id, email: JOIN_REQUEST.email }]);
  });
});

describe('the demo API', () => {
  it('refuses a token that is not one of the demo’s', async () => {
    await expect(api.context('Bearer some-other-token')).rejects.toMatchObject({
      extensions: { code: 'UNAUTHENTICATED' },
    });
  });

  it('knows the newcomer has no family', async () => {
    const { me } = await ask('{ me { familyId } }', { as: 'newcomer' });

    expect(me.familyId).toBeNull();
  });

  it('knows the parent belongs to the demo family', async () => {
    const { me } = await ask('{ me { familyId } }');

    expect(me.familyId).toBe(FAMILY_ID);
  });

  it('shows an added book on the next read', async () => {
    const { importBook } = await ask('mutation { importBook(sourceId: "1006") { id } }');
    await ask(
      `mutation { addToShelf(profileId: "${READERS.sam.id}", bookId: "${importBook.id}", shelf: TO_READ) { id } }`,
    );

    const { profile } = await ask(`{ profile(id: "${READERS.sam.id}") { shelf { book { title } } } }`);

    expect(profile.shelf).toEqual([{ book: { title: 'The Orchard Ledger' } }]);
  });

  it('unlocks parent actions with the demo PIN', async () => {
    const parentToken = await unlock();

    const { renewParentUnlock } = await ask('mutation { renewParentUnlock { token } }', { parentToken });

    expect(renewParentUnlock.token).toEqual(expect.any(String));
  });
});
