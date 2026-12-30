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
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { hashPin } from '../src/pin';
import { attemptParentUnlock } from '../src/unlock';

function fakeDb(row: Record<string, unknown>) {
  const selects: string[] = [];
  const updates: (readonly unknown[])[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      if (query.sql.startsWith('select')) {
        selects.push(query.sql);
        return { rows: [row] as R[] };
      }
      updates.push(query.parameters);
      return { rows: [] };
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
    async beginTransaction() {},
    async commitTransaction() {},
    async rollbackTransaction() {},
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
  return { db, selects, updates };
}

const RIGHT = '4821';
const WRONG = '0000';
const now = () => new Date('2026-11-08T12:00:00Z');
const inMinutes = (minutes: number) => new Date(now().getTime() + minutes * 60 * 1000);

describe('attemptParentUnlock', () => {
  let hash: string;
  beforeAll(async () => {
    hash = await hashPin(RIGHT);
  });

  const family = (columns: Record<string, unknown>) => ({
    parent_pin_hash: hash,
    failed_pin_attempts: null,
    pin_locked_until: null,
    pin_lockouts_in_a_row: null,
    ...columns,
  });

  it('reads the family row for update', async () => {
    const { db, selects } = fakeDb(family({}));
    await attemptParentUnlock(db, 'f', RIGHT, now);
    expect(selects).toEqual([expect.stringMatching(/ for update$/)]);
  });

  it('writes the row for the right PIN on a family with no history', async () => {
    const { db, updates } = fakeDb(family({}));
    expect(await attemptParentUnlock(db, 'f', RIGHT, now)).toEqual({ ok: true });
    expect(updates).toEqual([[0, null, 0, 'f']]);
  });

  it('stores one lockout more than the row had, with the longer lock', async () => {
    const { db, updates } = fakeDb(
      family({ failed_pin_attempts: 4, pin_locked_until: inMinutes(-1), pin_lockouts_in_a_row: 1 }),
    );
    await attemptParentUnlock(db, 'f', WRONG, now);
    expect(updates).toEqual([[0, inMinutes(30), 2, 'f']]);
  });

  it('clears the lockout count for the right PIN', async () => {
    const { db, updates } = fakeDb(
      family({ failed_pin_attempts: 0, pin_locked_until: inMinutes(-1), pin_lockouts_in_a_row: 3 }),
    );
    await attemptParentUnlock(db, 'f', RIGHT, now);
    expect(updates).toEqual([[0, null, 0, 'f']]);
  });

  it('neither checks the PIN nor writes while locked', async () => {
    const { db, updates } = fakeDb(family({ pin_locked_until: inMinutes(5), pin_lockouts_in_a_row: 2 }));
    expect(await attemptParentUnlock(db, 'f', RIGHT, now)).toEqual({
      ok: false,
      reason: 'locked',
      until: inMinutes(5),
    });
    expect(updates).toEqual([]);
  });
});
