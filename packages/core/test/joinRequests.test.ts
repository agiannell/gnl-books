import {
  type DatabaseConnection,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult,
} from 'kysely';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { denyJoinRequest } from '../src/joinRequests';

const familyId = '00000000-0000-4000-8000-000000000001';
const requestId = '00000000-0000-4000-8000-000000000002';

/** A database that throws `failures` in turn, one per statement, then reports `updatedRows` changed. */
function fakeDb({ failures = [], updatedRows = 1n }: { failures?: Error[]; updatedRows?: bigint } = {}) {
  const log: string[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>(): Promise<QueryResult<R>> {
      log.push('UPDATE');
      const failure = failures.shift();
      if (failure) throw failure;
      return { rows: [], numAffectedRows: updatedRows };
    },
    async *streamQuery() {},
  };
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return connection;
    }
    override async beginTransaction() {
      log.push('BEGIN');
    }
    override async commitTransaction() {
      log.push('COMMIT');
    }
    override async rollbackTransaction() {
      log.push('ROLLBACK');
    }
  }
  const db = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new Driver(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  }) as unknown as Db;
  return { db, log };
}

const conflict = () => Object.assign(new Error('conflict'), { code: 'OC000' });

describe('denyJoinRequest', () => {
  it('denies in a transaction', async () => {
    const { db, log } = fakeDb();
    expect(await denyJoinRequest(db, familyId, requestId)).toBe(true);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'COMMIT']);
  });

  it('tries again after a write conflict', async () => {
    const { db, log } = fakeDb({ failures: [conflict()] });
    expect(await denyJoinRequest(db, familyId, requestId)).toBe(true);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK', 'BEGIN', 'UPDATE', 'COMMIT']);
  });

  it('gives up on an error that is not a conflict', async () => {
    const boom = Object.assign(new Error('connection lost'), { code: '08006' });
    const { db, log } = fakeDb({ failures: [boom] });
    await expect(denyJoinRequest(db, familyId, requestId)).rejects.toBe(boom);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK']);
  });

  it('returns false when no open request matched', async () => {
    const { db } = fakeDb({ updatedRows: 0n });
    expect(await denyJoinRequest(db, familyId, requestId)).toBe(false);
  });
});
