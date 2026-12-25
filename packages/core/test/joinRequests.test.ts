import {
  type CompiledQuery,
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

function fakeDb({ failures = [], matches = true }: { failures?: Error[]; matches?: boolean } = {}) {
  const log: string[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>({ sql }: CompiledQuery): Promise<QueryResult<R>> {
      log.push(sql.split(' ')[0]!.toUpperCase());
      const failure = failures.shift();
      if (failure) throw failure;
      return { rows: (matches ? [{ cognito_sub: 'sub' }] : []) as R[] };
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
    expect(log).toEqual(['BEGIN', 'UPDATE', 'INSERT', 'COMMIT']);
  });

  it('tries again after a write conflict', async () => {
    const { db, log } = fakeDb({ failures: [conflict()] });
    expect(await denyJoinRequest(db, familyId, requestId)).toBe(true);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK', 'BEGIN', 'UPDATE', 'INSERT', 'COMMIT']);
  });

  it('gives up on an error that is not a conflict', async () => {
    const boom = Object.assign(new Error('connection lost'), { code: '08006' });
    const { db, log } = fakeDb({ failures: [boom] });
    await expect(denyJoinRequest(db, familyId, requestId)).rejects.toBe(boom);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'ROLLBACK']);
  });

  it('returns false when no open request matched', async () => {
    const { db, log } = fakeDb({ matches: false });
    expect(await denyJoinRequest(db, familyId, requestId)).toBe(false);
    expect(log).toEqual(['BEGIN', 'UPDATE', 'COMMIT']);
  });
});
