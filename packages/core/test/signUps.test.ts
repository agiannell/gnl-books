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

// A fake, because a real database won't produce these failures on demand.
function failingDb(code: string, failures = Infinity) {
  let attempts = 0;
  const connection: DatabaseConnection = {
    async executeQuery<R>(_query: CompiledQuery): Promise<QueryResult<R>> {
      attempts++;
      if (attempts <= failures) throw Object.assign(new Error('database says no'), { code });
      return { rows: [{ taken: 1 } as R] };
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
  it.each(['OC000', '40001', '23505'])('gives no place when a %s conflict outlasts the retries', async (code) => {
    const { db, attempts } = failingDb(code);

    await expect(takeSignUpPlace(db)).resolves.toBe(false);
    expect(attempts()).toBeGreaterThan(1);
  });

  it('tries again after a 23505, and gives the place', async () => {
    const { db } = failingDb('23505', 1);

    await expect(takeSignUpPlace(db)).resolves.toBe(true);
  });

  it('passes on any other database error rather than answering', async () => {
    const { db } = failingDb('42501');

    await expect(takeSignUpPlace(db)).rejects.toThrow('database says no');
  });
});
