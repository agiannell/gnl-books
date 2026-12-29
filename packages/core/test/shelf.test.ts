import { randomUUID } from 'node:crypto';
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import {
  addToShelf,
  DateInFutureError,
  finishEntry,
  logProgress,
  NotOnReadShelfError,
  NotStartedError,
  setDateRead,
  setReadingDates,
  StartAfterFinishError,
  addRead as addPastRead,
  removeRead,
  type Finish,
  type Shelf,
} from '../src/shelf';
import { ReadConflictError, type Read, type ReadingDates } from '../src/reads';

const familyId = randomUUID();
const profileId = randomUUID();
const bookId = randomUUID();
const entryId = randomUUID();
const readId = randomUUID();
const TODAY = '2026-06-15';

const dbError = (code: string) => Object.assign(new Error(`database error ${code}`), { code });

/** What the database does during one transaction. */
interface Attempt {
  /** The shelf the book is already on, if it has an entry. */
  existing?: Shelf;
  dateStarted?: string;
  dateRead?: string;
  secondRead?: boolean;
  dateIsLater?: boolean;
  insertError?: Error;
  updateError?: Error;
  commitError?: Error;
}

// A Kysely instance over a fake driver: the nth transaction behaves as the nth
// script entry says (one past the end succeeds, finding no entry), and every
// statement and transaction boundary is recorded.
function fakeDb(...script: Attempt[]) {
  const log: string[] = [];
  const updates: CompiledQuery[] = [];
  const inserts: CompiledQuery[] = [];
  const readInserts: CompiledQuery[] = [];
  const readUpdates: CompiledQuery[] = [];
  let current: Attempt = {};
  let deletedReads = 0;
  let began = 0;
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      const { sql } = query;
      const rows = (...r: object[]) => ({ rows: r as R[] });
      const recorded = { date_started: current.dateStarted ?? null, date_read: current.dateRead ?? null };
      if (sql.startsWith('insert into "reads"')) {
        readInserts.push(query);
        return rows();
      }
      if (sql.startsWith('update "reads"')) {
        readUpdates.push(query);
        return rows();
      }
      if (sql.startsWith('update "shelf_entries"') && sql.includes('"read_count"')) return rows();
      if (sql.includes('not exists')) return rows();
      if (sql.includes('count(*)')) return rows({ n: '0' });
      if (sql.startsWith('delete from "reads"')) {
        log.push('DELETE');
        deletedReads += 1;
        return rows();
      }
      if (sql.includes('from "reads"')) {
        if (current.existing !== 'read') return rows();
        const first = { id: readId, shelf_entry_id: entryId, ...recorded };
        const found = current.secondRead ? [first, { ...first, id: randomUUID(), date_read: '2020-01-01' }] : [first];
        return rows(...found.slice(deletedReads));
      }
      if (sql.includes(' as today')) return rows({ today: TODAY });
      if (sql.startsWith('insert into "shelf_entries"')) {
        log.push('INSERT');
        inserts.push(query);
        if (current.insertError) throw current.insertError;
        return rows();
      }
      if (sql.startsWith('update "shelf_entries"')) {
        log.push('UPDATE');
        updates.push(query);
        if (current.updateError) throw current.updateError;
        return rows();
      }
      if (sql.includes('from "profiles"')) return rows({ id: profileId, timezone: null });
      if (sql.includes('from "books"')) return rows({ id: bookId });
      if (sql.includes(' as later')) return rows({ later: current.dateIsLater ?? false });
      if (sql.startsWith('insert into "progress_events"')) return rows();
      // The one query for a book's entry, removed or not.
      if (sql.includes('"e"."removed_at" from')) {
        return current.existing ? rows({ id: entryId, shelf: current.existing, removed_at: null, ...recorded }) : rows();
      }
      if (sql.includes('from "shelf_entries" as "e"')) {
        return rows({ id: entryId, shelf: current.existing, series_position: null, pages: null, ...recorded });
      }
      throw new Error(`unexpected query: ${sql}`);
    },
    streamQuery() {
      throw new Error('not used');
    },
  };
  const driver: Driver = {
    async init() {},
    async acquireConnection() {
      return connection;
    },
    async beginTransaction() {
      current = script[began++] ?? {};
      deletedReads = 0;
      log.push('BEGIN');
    },
    async commitTransaction() {
      if (current.commitError) throw current.commitError;
      log.push('COMMIT');
    },
    async rollbackTransaction() {
      log.push('ROLLBACK');
    },
    async releaseConnection() {},
    async destroy() {},
  };
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  }) as unknown as Db;
  return { db, log, updates, inserts, readInserts, readUpdates };
}

const add = (db: Db, shelf: Shelf = 'to-read') => addToShelf(db, familyId, profileId, bookId, shelf);

// "today" is a SQL expression, so it has no parameter of its own to read.
function insertedValue({ sql, parameters }: CompiledQuery, column: string): unknown {
  const [, columnList, valueList] = /\((.*?)\) values \((.*)\)$/.exec(sql)!;
  const value = valueList!.split(', ')[columnList!.split(', ').indexOf(`"${column}"`)]!;
  if (value.includes('at time zone')) return 'today';
  return parameters[Number(/\$(\d+)/.exec(value)![1]) - 1];
}

describe('the finish date addToShelf records', () => {
  const addRead = (db: Db, finish?: Finish) => addToShelf(db, familyId, profileId, bookId, 'read', finish);

  it.each([
    ['today when nothing is said', undefined, 'today'],
    ['the date given', { dateRead: '2004-06-01' }, '2004-06-01'],
    ['no date when it is unknown', 'unknown' as const, null],
  ])('on a new entry is %s', async (_name, finish, expected) => {
    const { db, inserts } = fakeDb();
    await addRead(db, finish);
    expect(insertedValue(inserts[0]!, 'date_read')).toBe(expected);
  });

  it.each([
    ['today when nothing is said, whatever date was left on it', undefined, TODAY],
    ['the date given', { dateRead: '2004-06-01' }, '2004-06-01'],
    ['no date when it is unknown', 'unknown' as const, null],
  ])('on a moved entry is %s', async (_name, finish, expected) => {
    const { db, readInserts } = fakeDb({ existing: 'to-read', dateRead: '2003-01-01' });
    await addRead(db, finish);
    expect(insertedValue(readInserts[0]!, 'date_read')).toBe(expected);
  });

  it('on an entry already read does not change', async () => {
    const { db, log } = fakeDb({ existing: 'read' });
    await addRead(db, { dateRead: '2004-06-01' });
    expect(log).toEqual(['BEGIN', 'COMMIT']);
  });

  it('is refused when it is in the future, writing nothing', async () => {
    const { db, log } = fakeDb({ dateIsLater: true });
    await expect(addRead(db, { dateRead: '2999-01-01' })).rejects.toThrow(DateInFutureError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });
});

describe('setDateRead', () => {
  it.each(['2004-06-01', null])('saves %j on the latest read of a read book', async (date) => {
    const { db, readUpdates } = fakeDb({ existing: 'read' });
    await setDateRead(db, familyId, entryId, date);
    expect(readUpdates[0]!.sql).toContain('"date_read" = $1');
    expect(readUpdates[0]!.parameters).toEqual([date, readId]);
  });

  it('refuses a book that is not on Read, writing nothing', async () => {
    const { db, log } = fakeDb({ existing: 'currently-reading' });
    await expect(setDateRead(db, familyId, entryId, null)).rejects.toThrow(NotOnReadShelfError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('refuses a future date, writing nothing', async () => {
    const { db, log } = fakeDb({ existing: 'read', dateIsLater: true });
    await expect(setDateRead(db, familyId, entryId, '2999-01-01')).rejects.toThrow(DateInFutureError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });
});

describe('setReadingDates', () => {
  const entry = { existing: 'read' as const, dateStarted: '2026-02-01', dateRead: '2026-02-14' };
  const outOfOrder = { existing: 'read' as const, dateStarted: '2026-03-01', dateRead: '2026-02-14' };
  const set = (db: Db, dates: ReadingDates) => setReadingDates(db, familyId, entryId, dates);
  const written = ({ sql }: CompiledQuery) => ['date_started', 'date_read'].filter((column) => sql.includes(`"${column}" =`));

  it.each([
    ['only the start', { dateStarted: '2026-02-03' }, ['date_started']],
    ['only the finish', { dateRead: '2026-02-20' }, ['date_read']],
    ['both', { dateStarted: '2026-03-01', dateRead: '2026-03-09' }, ['date_started', 'date_read']],
    ['the same day for both', { dateStarted: '2026-03-01', dateRead: '2026-03-01' }, ['date_started', 'date_read']],
    ['a cleared start', { dateStarted: null }, ['date_started']],
  ])('writes %s', async (_name, dates, columns) => {
    const { db, readUpdates } = fakeDb(entry);
    await set(db, dates);
    expect(written(readUpdates[0]!)).toEqual(columns);
  });

  it.each([
    [
      'a start after the recorded finish',
      { dateStarted: '2026-02-15' },
      'This book was finished on Feb 14, 2026, so it cannot be started after that',
    ],
    [
      'a finish before the recorded start',
      { dateRead: '2026-01-31' },
      'This book was started on Feb 1, 2026, so it cannot be finished before that',
    ],
    [
      'a new pair in the wrong order',
      { dateStarted: '2026-03-09', dateRead: '2026-03-01' },
      'The start date, Mar 9, 2026, cannot be after the finish date, Mar 1, 2026',
    ],
  ])('refuses %s, naming the other date and writing nothing', async (_name, dates, message) => {
    const { db, log } = fakeDb(entry);
    const error = await set(db, dates).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(StartAfterFinishError);
    expect((error as Error).message).toBe(message);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it.each([
    ['the start cleared', { dateStarted: null }],
    ['the finish cleared', { dateRead: null }],
    ['both put right at once', { dateStarted: '2026-01-05', dateRead: '2026-01-09' }],
    ['the start put right', { dateStarted: '2026-02-01' }],
  ])('lets an entry that is out of order have %s', async (_name, dates) => {
    const { db, updates } = fakeDb(outOfOrder);
    await set(db, dates);
    expect(updates).toHaveLength(1);
  });

  it('refuses a future start, saying so', async () => {
    const { db, log } = fakeDb({ existing: 'currently-reading', dateIsLater: true });
    await expect(set(db, { dateStarted: '2999-01-01' })).rejects.toThrow(
      'A book cannot be started on a day that has not happened yet',
    );
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('sets the start of a book being read', async () => {
    const { db, updates } = fakeDb({ existing: 'currently-reading' });
    await set(db, { dateStarted: '2026-02-01' });
    expect(written(updates[0]!)).toEqual(['date_started']);
  });

  it('refuses a finish date on a book being read', async () => {
    const { db } = fakeDb({ existing: 'currently-reading' });
    await expect(set(db, { dateStarted: '2026-02-01', dateRead: '2026-02-02' })).rejects.toThrow(NotOnReadShelfError);
  });

  it.each([['2026-02-01'], [null]])('refuses a start of %j on a book on Want to read', async (dateStarted) => {
    const { db, log } = fakeDb({ existing: 'to-read' });
    await expect(set(db, { dateStarted })).rejects.toThrow(NotStartedError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('checks against the dates as read again when the transaction is retried', async () => {
    const { db, log } = fakeDb({ ...entry, commitError: dbError('40001') }, { ...entry, dateRead: '2026-02-02' });
    await expect(set(db, { dateStarted: '2026-02-10' })).rejects.toThrow('finished on Feb 2, 2026');
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK', 'BEGIN', 'ROLLBACK']);
  });

  it('is the rule setDateRead follows too', async () => {
    const { db } = fakeDb(entry);
    await expect(setDateRead(db, familyId, entryId, '2026-01-31')).rejects.toThrow(StartAfterFinishError);
  });
});

describe('finishing a book that has a start date', () => {
  const reading = { existing: 'currently-reading' as const, dateStarted: '2026-02-01' };

  it('is refused with a date before the start, writing nothing', async () => {
    const { db, log } = fakeDb(reading);
    await expect(finishEntry(db, familyId, entryId, { dateRead: '2026-01-31' })).rejects.toThrow(StartAfterFinishError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('works with a date on the day it was started', async () => {
    const { db, updates } = fakeDb(reading);
    await finishEntry(db, familyId, entryId, { dateRead: '2026-02-01' });
    expect(updates).toHaveLength(1);
  });

  it('is never refused when no date is given', async () => {
    const { db, updates } = fakeDb({ ...reading, dateStarted: '2999-01-01', dateRead: '2004-06-01' });
    await finishEntry(db, familyId, entryId);
    expect(updates).toHaveLength(1);
  });
});

describe('addToShelf to Read for a book that has a start date', () => {
  const addRead = (db: Db, finish?: Finish) => addToShelf(db, familyId, profileId, bookId, 'read', finish);
  const started = { dateStarted: '2026-02-01' };

  it('refuses a date before the start, writing nothing', async () => {
    const { db, log } = fakeDb({ existing: 'currently-reading', ...started });
    await expect(addRead(db, { dateRead: '2026-01-31' })).rejects.toThrow(StartAfterFinishError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('gives the read no start when the book is on Want to read, which does not show it', async () => {
    const { db, readInserts } = fakeDb({ existing: 'to-read', ...started });
    await addRead(db, { dateRead: '2026-01-31' });
    expect(insertedValue(readInserts[0]!, 'date_started')).toBeNull();
  });

  it('gives the read the start of a book on Want to read when the date is not before it', async () => {
    const { db, readInserts } = fakeDb({ existing: 'to-read', ...started });
    await addRead(db, { dateRead: '2026-02-01' });
    expect(insertedValue(readInserts[0]!, 'date_started')).toBe('2026-02-01');
  });

  it('keeps the start when the date is unknown', async () => {
    const { db, readInserts } = fakeDb({ existing: 'currently-reading', ...started });
    await addRead(db, 'unknown');
    expect(insertedValue(readInserts[0]!, 'date_started')).toBe('2026-02-01');
  });
});

describe('going to Read with no date given', () => {
  const later = { dateStarted: '2999-01-01' };
  const notLater = { dateStarted: TODAY };
  const startOfRead = (query: CompiledQuery) => insertedValue(query, 'date_started');

  const paths: [string, Shelf, (db: Db) => Promise<unknown>][] = [
    ['finishEntry', 'currently-reading', (db) => finishEntry(db, familyId, entryId)],
    ['addToShelf from Reading now', 'currently-reading', (db) => add(db, 'read')],
    ['addToShelf from Want to read', 'to-read', (db) => add(db, 'read')],
    ['addToShelf with an unknown date', 'currently-reading', (db) => addToShelf(db, familyId, profileId, bookId, 'read', 'unknown')],
  ];

  // A start after today can only be left from before, and the finish is today.
  it.each(paths)('gives the read no start later than today through %s', async (name, existing, finish) => {
    const { db, readInserts } = fakeDb({ existing, ...later });
    await finish(db);
    expect(startOfRead(readInserts[0]!)).toBe(name.includes('unknown') ? '2999-01-01' : null);
  });

  it.each(paths)('keeps a start that is not later through %s', async (_name, existing, finish) => {
    const { db, readInserts } = fakeDb({ existing, ...notLater });
    await finish(db);
    expect(startOfRead(readInserts[0]!)).toBe(TODAY);
  });

  it('adds no read to a book already on Read', async () => {
    const { db, readInserts } = fakeDb({ existing: 'read', dateRead: '2026-02-14' });
    await finishEntry(db, familyId, entryId);
    expect(readInserts).toEqual([]);
  });

  it('decides from the dates as read again when the transaction is retried', async () => {
    const existing = 'currently-reading' as const;
    const { db, readInserts } = fakeDb({ existing, ...notLater, commitError: dbError('40001') }, { existing, ...later });
    await finishEntry(db, familyId, entryId);
    expect(startOfRead(readInserts[1]!)).toBeNull();
  });
});

describe('a move off Read', () => {
  const read = { existing: 'read' as const, dateRead: '2026-02-14' };
  const shown = { id: readId, dateStarted: null, dateRead: '2026-02-14' };
  const moveOff = (db: Db, seenRead?: Read | null) =>
    addToShelf(db, familyId, profileId, bookId, 'to-read', 'today', seenRead);

  it.each([
    ['nothing is said about what was seen', undefined],
    ['the read seen is the one there', shown],
  ])('removes the only read when %s', async (_name, seenRead) => {
    const { db, log } = fakeDb(read);
    await moveOff(db, seenRead);
    expect(log).toContain('DELETE');
  });

  it.each([
    ['the page showed no read', null],
    ['the read seen is another', { ...shown, id: randomUUID() }],
    ['its start was not the one seen', { ...shown, dateStarted: '2026-02-01' }],
    ['its finish was not the one seen', { ...shown, dateRead: null }],
  ])('is refused, writing nothing, when %s', async (_name, seenRead) => {
    const { db, log } = fakeDb(read);
    await expect(moveOff(db, seenRead)).rejects.toThrow(ReadConflictError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it.each([
    ['nothing is said', undefined],
    ['the latest read is the one seen', shown],
  ])('is refused for a book read twice when %s', async (_name, seenRead) => {
    const { db, log } = fakeDb({ ...read, secondRead: true });
    await expect(moveOff(db, seenRead)).rejects.toThrow('read more than once');
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('checks the reads as they are when the transaction is retried', async () => {
    const { db, log } = fakeDb({ ...read, commitError: dbError('40001') }, { ...read, secondRead: true });
    await expect(moveOff(db, shown)).rejects.toThrow(ReadConflictError);
    expect(log.filter((statement) => statement === 'DELETE')).toHaveLength(1);
  });

  it('asks nothing of a move that removes no read', async () => {
    const { db } = fakeDb({ existing: 'currently-reading' });
    await expect(moveOff(db, null)).resolves.toBeDefined();
  });
});

describe('removeRead', () => {
  const read = { existing: 'read' as const, dateRead: '2026-02-14' };
  const shown = { dateStarted: null, dateRead: '2026-02-14' };

  it('removes a read whose dates are the ones seen', async () => {
    const { db, log } = fakeDb({ ...read, secondRead: true });
    await removeRead(db, familyId, readId, shown);
    expect(log).toEqual(['BEGIN', 'DELETE', 'UPDATE', 'COMMIT']);
  });

  it('is refused, writing nothing, when the dates are not the ones seen', async () => {
    const { db, log } = fakeDb({ ...read, secondRead: true });
    await expect(removeRead(db, familyId, readId, { ...shown, dateRead: null })).rejects.toThrow(ReadConflictError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('is rolled back when the read has become the only one of a book on Read', async () => {
    const { db, log } = fakeDb(read);
    await expect(removeRead(db, familyId, readId, shown)).rejects.toThrow('the only time');
    expect(log).toEqual(['BEGIN', 'DELETE', 'ROLLBACK']);
  });

  it('moves a book left with no read to Want to read when nothing is said', async () => {
    const { db, updates } = fakeDb(read);
    await removeRead(db, familyId, readId);
    expect(updates.at(-1)!.parameters).toContain('to-read');
  });
});

describe('the id of a new read', () => {
  const retried = { existing: 'currently-reading' as const, commitError: dbError('40001') };
  const adds: [string, (db: Db) => Promise<unknown>][] = [
    ['finishEntry', (db) => finishEntry(db, familyId, entryId)],
    ['addToShelf', (db) => add(db, 'read')],
    ['addRead', (db) => addPastRead(db, familyId, entryId, {})],
  ];

  it.each(adds)('is the same when %s runs its transaction again', async (_name, finish) => {
    const { db, readInserts } = fakeDb(retried, { existing: 'currently-reading' });
    await finish(db);
    expect(readInserts).toHaveLength(2);
    expect(insertedValue(readInserts[1]!, 'id')).toBe(insertedValue(readInserts[0]!, 'id'));
  });
});

describe('a book being read again', () => {
  const again = { existing: 'currently-reading' as const, dateStarted: '2026-03-01', dateRead: '2026-02-14' };

  it('takes a start after its earlier finish date', async () => {
    const { db, updates } = fakeDb({ ...again, dateStarted: '2026-02-01' });
    await setReadingDates(db, familyId, entryId, { dateStarted: '2026-03-01' });
    expect(updates[0]!.sql).toContain('"date_started" =');
    expect(updates[0]!.sql).not.toContain('date_read');
  });

  it('refuses a given finish date before the new start', async () => {
    const { db, log } = fakeDb(again);
    await expect(finishEntry(db, familyId, entryId, { dateRead: '2026-02-20' })).rejects.toThrow(StartAfterFinishError);
    expect(log).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('gives the new read its start when finished with a given date', async () => {
    const { db, readInserts } = fakeDb(again);
    await finishEntry(db, familyId, entryId, { dateRead: '2026-03-09' });
    expect(insertedValue(readInserts[0]!, 'date_started')).toBe('2026-03-01');
  });
});

describe('logging a page', () => {
  it('stamps the start only if it is empty', async () => {
    const { db, updates } = fakeDb({ existing: 'currently-reading' });
    await logProgress(db, familyId, entryId, { page: 10, source: 'web' });
    expect(updates[0]!.sql).toContain('coalesce(date_started,');
  });
});

describe('addToShelf when the same book is added twice at once', () => {
  it('runs again in a new transaction and returns the entry the other add made', async () => {
    const { db, log } = fakeDb({ insertError: dbError('23505') }, { existing: 'to-read' });
    await expect(add(db)).resolves.toMatchObject({ id: entryId });
    expect(log).toEqual(['BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'COMMIT']);
  });

  it('moves that entry when a different shelf was asked for', async () => {
    const { db, log, updates } = fakeDb({ insertError: dbError('23505') }, { existing: 'to-read' });
    await expect(add(db, 'read')).resolves.toMatchObject({ id: entryId });
    expect(log).toEqual(['BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'UPDATE', 'COMMIT']);
    expect(updates[0]!.parameters).toContain('read');
    expect(updates[0]!.parameters).toContain(entryId);
  });

  it('handles the duplicate being reported at commit', async () => {
    const { db, log } = fakeDb({ commitError: dbError('23505') }, { existing: 'to-read' });
    await expect(add(db)).resolves.toMatchObject({ id: entryId });
    expect(log).toEqual(['BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'COMMIT']);
  });

  it('throws any other error from the insert, without running again', async () => {
    const error = dbError('23503');
    const { db, log } = fakeDb({ insertError: error });
    await expect(add(db)).rejects.toBe(error);
    expect(log).toEqual(['BEGIN', 'INSERT', 'ROLLBACK']);
  });

  it('throws a duplicate key from an attempt that did not insert', async () => {
    const error = dbError('23505');
    const { db, log } = fakeDb({ existing: 'to-read', updateError: error });
    await expect(add(db, 'read')).rejects.toBe(error);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK']);
  });

  it('forgets an earlier insert when a conflict makes the transaction run again', async () => {
    const error = dbError('23505');
    const { db, log } = fakeDb({ commitError: dbError('40001') }, { existing: 'to-read', commitError: error });
    await expect(add(db)).rejects.toBe(error);
    expect(log).toEqual(['BEGIN', 'INSERT', 'ROLLBACK', 'BEGIN', 'ROLLBACK']);
  });

  it('runs again only once', async () => {
    const second = dbError('23505');
    const { db, log } = fakeDb({ insertError: dbError('23505') }, { insertError: second });
    await expect(add(db)).rejects.toBe(second);
    expect(log.filter((l) => l === 'BEGIN')).toHaveLength(2);
  });
});
