import { sql } from 'kysely';
import { Client, type PoolConfig } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '../src/db';
import { localUrl } from './liveDatabase';

// The connector can only sign in to a cluster, so its pool becomes a plain `pg.Pool` on the local server.
vi.mock('@aws/aurora-dsql-node-postgres-connector', async (importOriginal) => {
  const connector = await importOriginal<typeof import('@aws/aurora-dsql-node-postgres-connector')>();
  const { Pool } = await import('pg');
  class LocalPool extends Pool {
    constructor({ max, types }: PoolConfig) {
      super({ connectionString: process.env.LOCAL_PG_URL, max, types });
    }
  }
  return { ...connector, AuroraDSQLPool: LocalPool };
});

async function backendPid(db: Db): Promise<number> {
  const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db);
  return rows[0].pid;
}

async function terminateBackend(pid: number): Promise<void> {
  const client = new Client({ connectionString: localUrl });
  await client.connect();
  await client.query('select pg_terminate_backend($1)', [pid]);
  await client.end();
}

describe.skipIf(!localUrl)('createDb when the database closes an idle connection (live)', () => {
  it('runs the next query on a new connection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const db = createDb({ host: 'unused' });
    const closedPid = await backendPid(db);

    await terminateBackend(closedPid);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());

    expect(await backendPid(db)).not.toBe(closedPid);
    await db.destroy();
  });
});
