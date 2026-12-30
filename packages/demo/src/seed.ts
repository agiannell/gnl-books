import { DEFAULT_TIMEZONE, finishColumns, hashPin, localToday, setGoal, startColumns, type Db } from '@gnl-books/core';
import { sql } from 'kysely';
import {
  BOOKS,
  demoGoals,
  demoShelves,
  FAMILY_ID,
  FAMILY_NAME,
  fixedId,
  JOIN_REQUEST,
  lastUpdated,
  READERS,
} from './family';
import { DEMO_PEOPLE, DEMO_PIN } from './people';

// Rows are inserted directly: core's own functions make random ids and stamp today's date.
export async function seedDemoFamily(db: Db): Promise<void> {
  const { rows } = await sql<{ today: string }>`select ${localToday(DEFAULT_TIMEZONE)} as today`.execute(db);
  const today = rows[0]!.today;

  await db
    .insertInto('families')
    .values({ id: FAMILY_ID, name: FAMILY_NAME, parent_pin_hash: await hashPin(DEMO_PIN) })
    .execute();
  await db
    .insertInto('accounts')
    .values({ cognito_sub: DEMO_PEOPLE.parent.sub, family_id: FAMILY_ID, email: DEMO_PEOPLE.parent.email })
    .execute();
  await db
    .insertInto('profiles')
    .values(
      Object.values(READERS).map(({ isParent, ...reader }, index) => ({
        ...reader,
        family_id: FAMILY_ID,
        is_parent: isParent,
        // Readers are listed oldest first.
        created_at: new Date(Date.UTC(2020, 0, index + 1)),
      })),
    )
    .execute();

  await db
    .insertInto('books')
    .values(
      BOOKS.map((book) => ({
        id: book.id,
        source: book.sourceId === null ? ('manual' as const) : ('hardcover' as const),
        source_id: book.sourceId,
        title: book.title,
        authors: JSON.stringify(book.authors),
        pages: book.pages,
        ...('isbn13' in book && {
          isbn13: book.isbn13,
          release_year: book.releaseYear,
          series_name: book.seriesName ?? null,
          series_position: book.seriesPosition ?? null,
          description: book.description ?? null,
        }),
      })),
    )
    .execute();

  const now = new Date();
  const shelves = demoShelves(today);
  await db
    .insertInto('shelf_entries')
    .values(
      shelves.map((entry) => ({
        id: entry.id,
        profile_id: entry.profileId,
        book_id: entry.bookId,
        shelf: entry.shelf,
        date_added: entry.dateAdded,
        ...startColumns(entry.dateStarted ?? null),
        ...finishColumns(entry.dateRead ?? entry.earlierReads?.[0] ?? null),
        current_page: entry.currentPage ?? null,
        current_percent: entry.currentPercent ?? null,
        rating: entry.rating ?? null,
        review: entry.review ?? null,
        read_count: (entry.shelf === 'read' ? 1 : 0) + (entry.earlierReads?.length ?? 0),
        updated_at: lastUpdated(entry, now),
      })),
    )
    .execute();
  const onRead = shelves.filter((entry) => entry.shelf === 'read');
  const earlier = shelves.flatMap((entry) => (entry.earlierReads ?? []).map((dateRead) => ({ entry, dateRead })));
  await db
    .insertInto('reads')
    .values([
      ...onRead.map((entry) => ({
        id: entry.id,
        shelf_entry_id: entry.id,
        ...startColumns(entry.dateStarted ?? null),
        ...finishColumns(entry.dateRead ?? null),
      })),
      ...earlier.map(({ entry, dateRead }, index) => ({
        id: fixedId(7, index + 1),
        shelf_entry_id: entry.id,
        ...finishColumns(dateRead),
      })),
    ])
    .execute();
  const percentSaves = shelves.flatMap((entry) =>
    entry.currentPercent === undefined
      ? []
      : [{ shelf_entry_id: entry.id, percent: entry.currentPercent, at: lastUpdated(entry, now) }],
  );
  const pageSaves = shelves.flatMap((entry) => {
    if (entry.currentPage === undefined) return [];
    const pages = entry.savedPages?.map(({ day, page }) => ({ page, at: new Date(`${day}T18:00:00Z`) })) ?? [
      { page: entry.currentPage, at: lastUpdated(entry, now) },
    ];
    return pages.map(({ page, at }, index) => ({
      shelf_entry_id: entry.id,
      page,
      pages_read: page - (pages[index - 1]?.page ?? 0),
      at,
    }));
  });
  await db
    .insertInto('progress_events')
    .values(
      [...pageSaves, ...percentSaves].map((save, index) => ({
        ...save,
        id: fixedId(6, index + 1),
        source: 'web' as const,
      })),
    )
    .execute();

  for (const { profileId, year, target } of demoGoals(today)) {
    if (!(await setGoal(db, FAMILY_ID, profileId, year, target))) throw new Error(`No reader ${profileId}`);
  }

  await db
    .insertInto('join_requests')
    .values({
      id: JOIN_REQUEST.id,
      cognito_sub: JOIN_REQUEST.sub,
      email: JOIN_REQUEST.email,
      family_id: FAMILY_ID,
      created_at: sql<Date>`now() - interval '1 day'`,
    })
    .execute();
}
