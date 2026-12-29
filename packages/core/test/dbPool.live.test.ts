import { sql, type Kysely } from 'kysely';
import { Client, type PoolClient, type PoolConfig } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, withTransaction, type Db } from '../src/db';
import { localUrl } from './liveDatabase';

const { clients, closedPids, poolOverrides } = vi.hoisted(() => ({
  clients: [] as PoolClient[],
  closedPids: new Set<number>(),
  poolOverrides: {} as { idleTimeoutMillis?: number },
}));

// The connector can only sign in to a cluster, so its pool becomes a plain `pg.Pool` on the local server.
vi.mock('@aws/aurora-dsql-node-postgres-connector', async (importOriginal) => {
  const connector = await importOriginal<typeof import('@aws/aurora-dsql-node-postgres-connector')>();
  const { Pool } = await import('pg');
  class LocalPool extends Pool {
    constructor({ max, types, idleTimeoutMillis }: PoolConfig) {
      super({ connectionString: process.env.LOCAL_PG_URL, max, types, idleTimeoutMillis, ...poolOverrides });
      this.on('connect', (client) => {
        clients.push(client);
        const { processID } = client as PoolClient & { processID: number };
        client.once('end', () => closedPids.add(processID));
      });
    }
  }
  return { ...connector, AuroraDSQLPool: LocalPool };
});

describe.skipIf(!localUrl)('createDb when the database closes a connection (live)', () => {
  const terminatedLine = [
    'Database connection failed',
    '{"code":"57P01","message":"terminating connection due to administrator command"}',
  ];
  let db: Db;
  let other: Client;
  const uncaught: string[] = [];
  const recordUncaught = (error: Error) => uncaught.push(error.message);

  beforeAll(async () => {
    other = new Client({ connectionString: localUrl });
    await other.connect();
  });

  afterAll(async () => {
    await other.end();
  });

  beforeEach(() => {
    clients.length = 0;
    delete poolOverrides.idleTimeoutMillis;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(console.warn).mockClear();
    db = createDb({ host: 'unused' });
    uncaught.length = 0;
    process.on('uncaughtException', recordUncaught);
  });

  // Vitest reports an uncaught exception apart from the tests; this fails the one that caused it.
  afterEach(async () => {
    await db.destroy();
    process.off('uncaughtException', recordUncaught);
    expect(uncaught).toEqual([]);
  });

  async function backendPid(executor: Kysely<any>): Promise<number> {
    const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(executor);
    return rows[0].pid;
  }

  async function terminate(pid: number): Promise<void> {
    await other.query('select pg_terminate_backend($1)', [pid]);
  }

  async function connectionClosed(pid: number): Promise<void> {
    await vi.waitFor(() => expect(closedPids).toContain(pid));
  }

  async function cutDuringQuery(
    executor: Kysely<any>,
    pid: number,
    cut: () => unknown,
    reason: string,
  ): Promise<void> {
    const query = sql`select pg_sleep(10)`.execute(executor);
    const rejected = expect(query).rejects.toThrow(reason);

    await vi.waitFor(async () => {
      const { rows } = await other.query('select wait_event from pg_stat_activity where pid = $1', [pid]);
      expect(rows).toEqual([{ wait_event: 'PgSleep' }]);
    });
    await cut();

    await rejected;
    await query;
  }

  function terminateDuringQuery(executor: Kysely<any>, pid: number): Promise<void> {
    return cutDuringQuery(executor, pid, () => terminate(pid), 'terminating connection');
  }

  it('runs the next query on a new connection after an idle one is closed, with one warning', async () => {
    const closedPid = await backendPid(db);

    await terminate(closedPid);
    await connectionClosed(closedPid);

    expect(await backendPid(db)).not.toBe(closedPid);
    expect(vi.mocked(console.warn).mock.calls).toEqual([terminatedLine]);
  });

  it('logs one warning for a connection cut without a word from the server', async () => {
    const closedPid = await backendPid(db);
    const cutSocket = () => (clients[0] as unknown as Client).connection.stream.destroy();

    await expect(cutDuringQuery(db, closedPid, cutSocket, 'Connection terminated unexpectedly')).rejects.toThrow();

    await connectionClosed(closedPid);
    expect(await backendPid(db)).not.toBe(closedPid);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Database connection failed', '{"message":"Connection terminated unexpectedly"}'],
    ]);
    await terminate(closedPid);
  });

  it('logs nothing when destroying the database closes its connections', async () => {
    const closedPid = await backendPid(db);

    await db.destroy();
    await connectionClosed(closedPid);

    expect(console.warn).not.toHaveBeenCalled();
  });

  it('logs nothing when the pool closes a connection for being idle', async () => {
    poolOverrides.idleTimeoutMillis = 50;
    const shortLived = createDb({ host: 'unused' });
    const closedPid = await backendPid(shortLived);

    await connectionClosed(closedPid);

    expect(console.warn).not.toHaveBeenCalled();
    await shortLived.destroy();
  });

  it('rejects the query that was running, and runs the next on a new connection', async () => {
    const closedPid = await backendPid(db);

    await expect(terminateDuringQuery(db, closedPid)).rejects.toThrow('terminating connection');

    expect(await backendPid(db)).not.toBe(closedPid);
    await connectionClosed(closedPid);
    expect(vi.mocked(console.warn).mock.calls).toEqual([terminatedLine]);
  });

  it('rejects a transaction closed during a query, without running it again', async () => {
    let runs = 0;
    let closedPid = 0;

    const transaction = withTransaction(db, async (trx) => {
      runs++;
      closedPid = await backendPid(trx);
      await terminateDuringQuery(trx, closedPid);
    });

    // Kysely's failed rollback replaces the reason, which only the log line keeps.
    await expect(transaction).rejects.toThrow(/^Client was closed and is not queryable$/);
    await connectionClosed(closedPid);
    expect(runs).toBe(1);
    expect(await backendPid(db)).not.toBe(closedPid);
    expect(vi.mocked(console.warn).mock.calls).toEqual([terminatedLine]);
  });

  it('rejects a transaction closed between two queries, without running it again', async () => {
    let runs = 0;
    let closedPid = 0;

    const transaction = withTransaction(db, async (trx) => {
      runs++;
      closedPid = await backendPid(trx);
      await terminate(closedPid);
      await connectionClosed(closedPid);
      await backendPid(trx);
    });

    await expect(transaction).rejects.toThrow('not queryable');
    expect(runs).toBe(1);
    expect(await backendPid(db)).not.toBe(closedPid);
    expect(vi.mocked(console.warn).mock.calls).toEqual([terminatedLine]);
  });

  it('adds no error listeners when a connection is used again', async () => {
    await backendPid(db);
    const listeners = clients[0].listenerCount('error');

    await backendPid(db);
    await backendPid(db);

    expect(clients).toHaveLength(1);
    expect(clients[0].listenerCount('error')).toBe(listeners);
  });
});
