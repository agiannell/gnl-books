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
import { editProfile, renameProfile, updateProfileLook } from '../src/profiles';

const FAMILY = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';

function fakeDb(rows: unknown[]) {
  const log: { sql: string; parameters?: readonly unknown[] }[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>({ sql, parameters }: CompiledQuery): Promise<QueryResult<R>> {
      log.push({ sql, parameters });
      return { rows: rows as R[] };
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
      log.push({ sql: 'BEGIN' });
    },
    async commitTransaction() {
      log.push({ sql: 'COMMIT' });
    },
    async rollbackTransaction() {
      log.push({ sql: 'ROLLBACK' });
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
  return { db, log };
}

const row = { id: PROFILE, name: 'Sam', emoji: '🦊', color: '#3366cc', is_parent: false };
const scope = 'where "id" = $3 and "family_id" = $4 returning "id", "name", "emoji", "color", "is_parent"';

describe('updateProfileLook', () => {
  it('writes only the emoji and color, within the family, in a transaction', async () => {
    const { db, log } = fakeDb([row]);
    const extra = { emoji: '🦊', color: '#3366cc', name: 'Mallory', is_parent: true };
    await updateProfileLook(db, FAMILY, PROFILE, extra);
    expect(log).toEqual([
      { sql: 'BEGIN' },
      {
        sql: `update "profiles" set "emoji" = $1, "color" = $2 ${scope}`,
        parameters: ['🦊', '#3366cc', PROFILE, FAMILY],
      },
      { sql: 'COMMIT' },
    ]);
  });
});

describe('renameProfile', () => {
  const renaming = scope.replace('$3', '$2').replace('$4', '$3');

  it('writes only the name, within the family, and returns the profile', async () => {
    const { db, log } = fakeDb([row]);
    expect(await renameProfile(db, FAMILY, PROFILE, 'Sam')).toEqual({
      id: PROFILE,
      name: 'Sam',
      emoji: '🦊',
      color: '#3366cc',
      isParent: false,
    });
    expect(log[1]).toEqual({
      sql: `update "profiles" set "name" = $1 ${renaming}`,
      parameters: ['Sam', PROFILE, FAMILY],
    });
  });

  it('is undefined when no row of the family matched', async () => {
    const { db } = fakeDb([]);
    expect(await renameProfile(db, FAMILY, PROFILE, 'Sam')).toBeUndefined();
  });

  it('is undefined for a malformed id, without a query', async () => {
    const { db, log } = fakeDb([row]);
    expect(await renameProfile(db, FAMILY, 'nope', 'Sam')).toBeUndefined();
    expect(log).toEqual([]);
  });
});

describe('editProfile', () => {
  it('writes only the name and parent flag, within the family, in a transaction', async () => {
    const { db, log } = fakeDb([row]);
    const extra = { name: 'Sam', isParent: true, emoji: '🐢', family_id: PROFILE };
    await editProfile(db, FAMILY, PROFILE, extra);
    expect(log).toEqual([
      { sql: 'BEGIN' },
      {
        sql: `update "profiles" set "name" = $1, "is_parent" = $2 ${scope}`,
        parameters: ['Sam', true, PROFILE, FAMILY],
      },
      { sql: 'COMMIT' },
    ]);
  });
});
