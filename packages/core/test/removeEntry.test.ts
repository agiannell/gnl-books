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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { removeEntry } from '../src/shelf';
import { captureOutput } from './capturedOutput';

// The mark saves, and the clean-up's look for expired entries fails.
function dbWithFailingCleanup(): Db {
  const connection: DatabaseConnection = {
    async executeQuery<R>({ sql }: CompiledQuery): Promise<QueryResult<R>> {
      if (sql.startsWith('select')) throw new Error('the database went away');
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
    async beginTransaction() {},
    async commitTransaction() {},
    async rollbackTransaction() {},
    async releaseConnection() {},
    async destroy() {},
  };
  return new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  }) as unknown as Db;
}

describe('removeEntry when the clean-up after it fails', () => {
  let output: ReturnType<typeof captureOutput>;
  beforeEach(() => {
    output = captureOutput();
  });
  afterEach(() => output.restore());

  it('still says the book was removed', async () => {
    await expect(removeEntry(dbWithFailingCleanup(), randomUUID(), randomUUID())).resolves.toBe(true);
  });

  it('logs the failure', async () => {
    await removeEntry(dbWithFailingCleanup(), randomUUID(), randomUUID());
    expect(output.lines()).toMatchObject([
      { level: 'error', event: 'removal_cleanup_failed', error: { message: 'the database went away' } },
    ]);
  });
});
