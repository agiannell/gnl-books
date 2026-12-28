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
import type { DB } from '../src/schema';
import { takeSignUpPlace } from '../src/signUps';

// The counting itself is in signUps.live.test.ts; this is for failures a real database won't produce on demand.
function failingDb(code: string) {
  let attempts = 0;
  const connection: DatabaseConnection = {
    async executeQuery<R>(_query: CompiledQuery): Promise<QueryResult<R>> {
      attempts++;
      throw Object.assign(new Error('database says no'), { code });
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
  const db = new Kysely<DB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { db, attempts: () => attempts };
}

describe('takeSignUpPlace', () => {
  it.each(['OC000', '40001'])('gives no place when a %s conflict outlasts the retries', async (code) => {
    const { db, attempts } = failingDb(code);

    await expect(takeSignUpPlace(db)).resolves.toBe(false);
    expect(attempts()).toBeGreaterThan(1);
  });

  it('passes on any other database error rather than answering', async () => {
    const { db } = failingDb('42501');

    await expect(takeSignUpPlace(db)).rejects.toThrow('database says no');
  });
});
