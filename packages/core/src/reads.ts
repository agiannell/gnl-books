import { MAX_READS } from '@gnl-books/limits';
import { sql } from 'kysely';
import { withTransaction, type Db } from './db';
import { finishColumns, readingDatesOf, startColumns, type DateColumns } from './partialDate';
import type { Shelf } from './shelf';

export interface Read {
  id: string;
  dateStarted: string | null;
  dateRead: string | null;
}

export { MAX_READS };

export class TooManyReadsError extends Error {
  constructor() {
    super(`A book can have at most ${MAX_READS} reads`);
    this.name = 'TooManyReadsError';
  }
}

export class ReadConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadConflictError';
  }
}

export type ReadDates = Pick<Read, 'dateStarted' | 'dateRead'>;

export const sameDates = (one: ReadDates, other: ReadDates) =>
  one.dateStarted === other.dateStarted && one.dateRead === other.dateRead;

/** The dates to set: one left out stays as it is, and null clears it. */
export interface ReadingDates {
  dateStarted?: string | null | undefined;
  dateRead?: string | null | undefined;
}

export const dateColumns = ({ dateStarted, dateRead }: ReadingDates) =>
  // The spread loses that each pair comes whole.
  ({
    ...(dateStarted !== undefined && startColumns(dateStarted)),
    ...(dateRead !== undefined && finishColumns(dateRead)),
  }) as DateColumns;

const latestFirst = (db: Db) =>
  db
    .selectFrom('reads')
    .select(['id', 'shelf_entry_id', 'date_started', 'date_started_precision', 'date_read', 'date_read_precision'])
    .orderBy('date_read', (order) => order.desc().nullsLast())
    // 'day' < 'month' < 'year': on one first day, the exact date is the later one.
    .orderBy((eb) => eb.fn.coalesce('date_read_precision', sql.lit('day')))
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc');

type ReadRow = Parameters<typeof readingDatesOf>[0] & { id: string };

const toRead = (row: ReadRow): Read => ({ id: row.id, ...readingDatesOf(row) });

type RecordedEntry = Read & { shelf: Shelf };

export async function readsOfEntries(db: Db, familyId: string, entries: RecordedEntry[]): Promise<Map<string, Read[]>> {
  if (entries.length === 0) return new Map();
  const rows = await latestFirst(db)
    .where(
      'shelf_entry_id',
      'in',
      entries.map((e) => e.id),
    )
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom('shelf_entries as e')
          .innerJoin('profiles as p', 'p.id', 'e.profile_id')
          .select('e.id')
          .whereRef('e.id', '=', 'reads.shelf_entry_id')
          .where('p.family_id', '=', familyId),
      ),
    )
    .execute();
  const reads = new Map<string, Read[]>(entries.map((e) => [e.id, []]));
  for (const row of rows) reads.get(row.shelf_entry_id)!.push(toRead(row));

  for (const { id, shelf, dateStarted, dateRead } of entries) {
    if (shelf === 'read' && reads.get(id)!.length === 0) reads.set(id, [{ id, dateStarted, dateRead }]);
  }
  return reads;
}

const legacyEntries = (db: Db, familyId: string, entryIds: string[]) =>
  db
    .selectFrom('shelf_entries as e')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select(['e.id', 'e.date_started', 'e.date_started_precision', 'e.date_read', 'e.date_read_precision'])
    .where('p.family_id', '=', familyId)
    .where('e.id', 'in', entryIds)
    .where('e.shelf', '=', 'read')
    .where(({ not, exists, selectFrom }) =>
      not(exists(selectFrom('reads as r').select('r.id').whereRef('r.shelf_entry_id', '=', 'e.id'))),
    )
    .execute();

/**
 * Call before changing an entry's reads. A legacy read is written under the entry's id,
 * as in the migration's copy, so that the two conflict instead of both adding one.
 */
export async function recordLegacyReads(db: Db, familyId: string, entryIds: string[]): Promise<void> {
  if (entryIds.length === 0 || (await legacyEntries(db, familyId, entryIds)).length === 0) return;

  // Committed on its own: a read added and removed in one transaction would not conflict with the copy.
  await withTransaction(db, async (trx) => {
    const legacy = await legacyEntries(trx, familyId, entryIds);
    if (legacy.length === 0) return;
    await trx
      .insertInto('reads')
      .values(legacy.map(({ id, ...dates }) => ({ id, shelf_entry_id: id, ...dates })))
      .onConflict((conflict) => conflict.column('id').doNothing())
      .execute();
    await trx
      .updateTable('shelf_entries')
      .set({ read_count: 1 })
      .where(
        'id',
        'in',
        legacy.map((e) => e.id),
      )
      .execute();
  });
}

/**
 * `shelf` is where the entry is going: off Read, its start date is that of the
 * reading under way, not the latest read's.
 *
 * Every change to reads must end here: writing the entry row is what makes two
 * changes at once conflict, as DSQL sees only writes to the same row.
 */
export async function followReads(trx: Db, entryId: string, shelf: Shelf): Promise<number> {
  const reads = await latestFirst(trx).where('shelf_entry_id', '=', entryId).execute();
  const latest = reads[0];
  await trx
    .updateTable('shelf_entries')
    .set({
      read_count: reads.length,
      date_read: latest?.date_read ?? null,
      date_read_precision: latest?.date_read_precision ?? null,
      ...(shelf === 'read' && {
        date_started: latest?.date_started ?? null,
        date_started_precision: latest?.date_started_precision ?? null,
      }),
      updated_at: sql`now()`,
    })
    .where('id', '=', entryId)
    .execute();
  return reads.length;
}

export async function insertRead(
  trx: Db,
  entryId: string,
  read: { id: string; dateStarted: Parameters<typeof startColumns>[0]; dateRead: Parameters<typeof finishColumns>[0] },
): Promise<void> {
  await trx
    .insertInto('reads')
    .values({
      id: read.id,
      shelf_entry_id: entryId,
      ...startColumns(read.dateStarted),
      ...finishColumns(read.dateRead),
    })
    .execute();
}

export async function requireRoomForRead(trx: Db, entryId: string): Promise<void> {
  const { n } = await trx
    .selectFrom('reads')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('shelf_entry_id', '=', entryId)
    .executeTakeFirstOrThrow();
  if (Number(n) >= MAX_READS) throw new TooManyReadsError();
}

export async function findRead(trx: Db, entryId: string, readId: string): Promise<Read | undefined> {
  const row = await latestFirst(trx).where('shelf_entry_id', '=', entryId).where('id', '=', readId).executeTakeFirst();
  return row && toRead(row);
}

export const findLatestRead = async (trx: Db, entryId: string): Promise<Read | undefined> => {
  const row = await latestFirst(trx).where('shelf_entry_id', '=', entryId).limit(1).executeTakeFirst();
  return row && toRead(row);
};

export const findReads = async (trx: Db, entryId: string): Promise<Read[]> =>
  (await latestFirst(trx).where('shelf_entry_id', '=', entryId).execute()).map(toRead);

export async function changeRead(trx: Db, readId: string, dates: ReadingDates): Promise<void> {
  const columns = dateColumns(dates);
  if (Object.keys(columns).length === 0) return;
  await trx.updateTable('reads').set(columns).where('id', '=', readId).execute();
}

export async function deleteRead(trx: Db, readId: string): Promise<void> {
  await trx.deleteFrom('reads').where('id', '=', readId).execute();
}

/** An id with no row comes back as it is: a legacy read goes by its entry's id. */
export async function entryIdOfRead(db: Db, familyId: string, readId: string): Promise<string> {
  const row = await db
    .selectFrom('reads as r')
    .innerJoin('shelf_entries as e', 'e.id', 'r.shelf_entry_id')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .select('e.id')
    .where('r.id', '=', readId)
    .where('p.family_id', '=', familyId)
    .executeTakeFirst();
  return row?.id ?? readId;
}

/**
 * By profile id; a profile with none is left out.
 * One statement, so a legacy read being written down meanwhile is counted once.
 */
export async function countReadsFinished(
  db: Db,
  familyId: string,
  profileIds: string[],
  from: string,
  to: string,
): Promise<Map<string, number>> {
  const rows = await db
    .selectFrom('shelf_entries as e')
    .innerJoin('profiles as p', 'p.id', 'e.profile_id')
    .leftJoin('reads as r', 'r.shelf_entry_id', 'e.id')
    .select((eb) => ['e.profile_id', eb.fn.countAll<string>().as('n')])
    .where('p.family_id', '=', familyId)
    .where('e.profile_id', 'in', profileIds)
    .where('e.removed_at', 'is', null)
    .where(({ eb, and, or }) =>
      or([
        and([eb('r.date_read', '>=', from), eb('r.date_read', '<=', to)]),
        and([
          eb('r.id', 'is', null),
          eb('e.shelf', '=', 'read'),
          eb('e.date_read', '>=', from),
          eb('e.date_read', '<=', to),
        ]),
      ]),
    )
    .groupBy('e.profile_id')
    .execute();
  return new Map(rows.map((row) => [row.profile_id, Number(row.n)]));
}
