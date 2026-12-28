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

  beforeEach(() => {
    pools.length = 0;
    createDb({ host: 'abc.dsql.us-west-2.on.aws' });
  });

  function connectFakeClient() {
    const connection = new EventEmitter();
    const client = Object.assign(new EventEmitter(), { connection, end: vi.fn() });
    pools[0].emit('connect', client as unknown as PoolClient);
    return { client, connection };
  }

  it('does not throw', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() => pools[0].emit('error', failure)).not.toThrow();
  });

  it('does not throw or log when the connection is in use', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warn.mockClear();
    const { client } = connectFakeClient();

    expect(() => client.emit('error', failure)).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });

  it('ends a connection the server reports a FATAL error on', () => {
    const { client, connection } = connectFakeClient();

    connection.emit('errorMessage', { severity: 'FATAL' });

    expect(client.end).toHaveBeenCalledOnce();
  });

  it('keeps a connection after an ordinary query error', () => {
    const { client, connection } = connectFakeClient();

    connection.emit('errorMessage', { severity: 'ERROR' });

    expect(client.end).not.toHaveBeenCalled();
  });

  it('logs one warning with only the code and message of the error', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warn.mockClear();

    pools[0].emit('error', failure);

    expect(warn.mock.calls).toEqual([
      [
        'Idle database connection failed',
        '{"code":"57P01","message":"terminating connection due to administrator command"}',
      ],
    ]);
  });
});
