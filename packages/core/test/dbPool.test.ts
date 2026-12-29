import { EventEmitter } from 'node:events';
import type { AuroraDSQLPool } from '@aws/aurora-dsql-node-postgres-connector';
import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/db';

const pools: AuroraDSQLPool[] = [];

vi.mock('@aws/aurora-dsql-node-postgres-connector', async (importOriginal) => {
  const connector = await importOriginal<typeof import('@aws/aurora-dsql-node-postgres-connector')>();
  class RecordedPool extends connector.AuroraDSQLPool {
    constructor(...config: ConstructorParameters<typeof connector.AuroraDSQLPool>) {
      super(...config);
      pools.push(this);
    }
  }
  return { ...connector, AuroraDSQLPool: RecordedPool };
});

describe('a connection failing in the pool of createDb', () => {
  const failure = Object.assign(new Error('terminating connection due to administrator command'), {
    code: '57P01',
    client: { password: 'database-token' },
  });

  const failureLine = [
    'Database connection failed',
    '{"code":"57P01","message":"terminating connection due to administrator command"}',
  ];

  beforeEach(() => {
    pools.length = 0;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(console.warn).mockClear();
    createDb({ host: 'abc.dsql.us-west-2.on.aws' });
  });

  function connectFakeClient() {
    const connection = new EventEmitter();
    const client = Object.assign(new EventEmitter(), { connection, end: vi.fn() });
    pools[0].emit('connect', client as unknown as PoolClient);
    return { client, connection };
  }

  it('does not throw or log on the pool error event, which the client reports', () => {
    expect(() => pools[0].emit('error', failure)).not.toThrow();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('logs one warning with only the code and message of a client error', () => {
    const { client } = connectFakeClient();

    client.emit('error', failure);

    expect(vi.mocked(console.warn).mock.calls).toEqual([failureLine]);
  });

  it('logs only the first error of a client', () => {
    const { client } = connectFakeClient();

    client.emit('error', failure);
    client.emit('error', new Error('Connection terminated unexpectedly'));

    expect(vi.mocked(console.warn).mock.calls).toEqual([failureLine]);
  });

  it('logs and ends a connection the server reports a FATAL error on', () => {
    const { client, connection } = connectFakeClient();

    connection.emit('errorMessage', Object.assign(failure, { severity: 'FATAL' }));

    expect(vi.mocked(console.warn).mock.calls).toEqual([failureLine]);
    expect(client.end).toHaveBeenCalledOnce();
  });

  it('keeps a connection, and logs nothing, after an ordinary query error', () => {
    const { client, connection } = connectFakeClient();

    connection.emit('errorMessage', { severity: 'ERROR' });

    expect(console.warn).not.toHaveBeenCalled();
    expect(client.end).not.toHaveBeenCalled();
  });
});
