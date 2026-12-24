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
import { addToShelf, DateInFutureError, NotOnReadShelfError, setDateRead, type Finish, type Shelf } from '../src/shelf';

const familyId = randomUUID();
const profileId = randomUUID();
const bookId = randomUUID();
const entryId = randomUUID();

const dbError = (code: string) => Object.assign(new Error(`database error ${code}`), { code });

/** What the database does during one transaction. */
interface Attempt {
  /** The shelf the book is already on, if it has an entry. */
  existing?: Shelf;
  /** What the database answers when asked whether a given date is after today. */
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
  let current: Attempt = {};
  let began = 0;
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      const { sql } = query;
      const rows = (...r: object[]) => ({ rows: r as R[] });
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
      if (sql.includes('from "shelf_entries" as "e"')) {
        return rows({ id: entryId, shelf: current.existing, series_position: null });
      }
      if (sql.includes('from "shelf_entries"')) {
        return current.existing ? rows({ id: entryId, shelf: current.existing }) : rows();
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
  return { db, log, updates, inserts };
}

const add = (db: Db, shelf: Shelf = 'to-read') => addToShelf(db, familyId, profileId, bookId, shelf);

/** The value an insert gives one column; "today" is a SQL expression, so it shows as its time zone parameter. */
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

  it('on a moved entry keeps a saved date over today', async () => {
    const { db, updates } = fakeDb({ existing: 'to-read' });
    await addRead(db);
    expect(updates[0]!.sql).toContain('coalesce(date_read,');
  });

  it('on a moved entry is replaced by a given date', async () => {
    const { db, updates } = fakeDb({ existing: 'to-read' });
    await addRead(db, { dateRead: '2004-06-01' });
    expect(updates[0]!.sql).not.toContain('coalesce');
    expect(updates[0]!.parameters).toContain('2004-06-01');
  });

  it('on a moved entry is left alone when it is unknown', async () => {
    const { db, updates } = fakeDb({ existing: 'to-read' });
    await addRead(db, 'unknown');
    expect(updates[0]!.sql).not.toContain('date_read');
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
  it.each(['2004-06-01', null])('saves %j on a read book', async (date) => {
    const { db, updates } = fakeDb({ existing: 'read' });
    await setDateRead(db, familyId, entryId, date);
    expect(updates[0]!.sql).toContain('"date_read" = $1');
    expect(updates[0]!.parameters[0]).toBe(date);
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
