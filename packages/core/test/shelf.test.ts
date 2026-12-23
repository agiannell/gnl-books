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
import { addToShelf, type Shelf } from '../src/shelf';

const familyId = randomUUID();
const profileId = randomUUID();
const bookId = randomUUID();
const entryId = randomUUID();

const dbError = (code: string) => Object.assign(new Error(`database error ${code}`), { code });

/** What the database does during one transaction. */
interface Attempt {
  /** The shelf the book is already on, if it has an entry. */
  existing?: Shelf;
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
  let current: Attempt = {};
  let began = 0;
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      const { sql } = query;
      const rows = (...r: object[]) => ({ rows: r as R[] });
      if (sql.startsWith('insert into "shelf_entries"')) {
        log.push('INSERT');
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
      if (sql.includes('from "shelf_entries" as "e"')) return rows({ id: entryId, series_position: null });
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
  return { db, log, updates };
}

const add = (db: Db, shelf: Shelf = 'to-read') => addToShelf(db, familyId, profileId, bookId, shelf);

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
