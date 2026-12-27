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
import { editManualBook } from '../src/books/cache';
import type { Db } from '../src/db';

// CI has no database: the live test proves the queries, this proves who is let through.
function fakeDb(holdingFamilies: string[]) {
  const log: CompiledQuery[] = [];
  const boundaries: string[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      log.push(query);
      if (query.sql.startsWith('select')) return { rows: holdingFamilies.map((family_id) => ({ family_id })) as R[] };
      return { rows: [], numAffectedRows: 1n };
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
      boundaries.push(`BEGIN after ${log.length}`);
    },
    async commitTransaction() {
      boundaries.push(`COMMIT after ${log.length}`);
    },
    async rollbackTransaction() {
      boundaries.push('ROLLBACK');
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
  return { db, log, boundaries };
}

const details = { title: 'T', authors: ['A'] };
const updates = (log: CompiledQuery[]) => log.filter((query) => query.sql.startsWith('update'));

describe('editManualBook', () => {
  it('checks who holds the book and changes it in one transaction', async () => {
    const { db, log, boundaries } = fakeDb(['mine']);
    await expect(editManualBook(db, 'mine', randomUUID(), details)).resolves.toBe(true);
    expect(log).toHaveLength(2);
    expect(boundaries).toEqual(['BEGIN after 0', 'COMMIT after 2']);
  });

  it('only updates a book entered by hand', async () => {
    const { db, log } = fakeDb(['mine']);
    await editManualBook(db, 'mine', randomUUID(), details);
    expect(updates(log)[0]!.sql).toMatch(/where "id" = \$\d+ and "source" = \$\d+$/);
    expect(updates(log)[0]!.parameters.at(-1)).toBe('manual');
  });

  it.each([
    ['is on no shelf', []],
    ['is only on another family’s shelf', ['theirs']],
    ['is on another family’s shelf too', ['mine', 'theirs']],
  ])('refuses a book that %s, and writes nothing', async (_name, holdingFamilies) => {
    const { db, log } = fakeDb(holdingFamilies);
    await expect(editManualBook(db, 'mine', randomUUID(), details)).resolves.toBe(false);
    expect(updates(log)).toEqual([]);
  });

  it('asks the database nothing about an id that is not a uuid', async () => {
    const { db, log } = fakeDb(['mine']);
    await expect(editManualBook(db, 'mine', 'nope', details)).resolves.toBe(false);
    expect(log).toEqual([]);
  });
});
