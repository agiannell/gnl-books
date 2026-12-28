import type { AuroraDSQLPool } from '@aws/aurora-dsql-node-postgres-connector';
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

describe('an idle connection failing in the pool of createDb', () => {
  const failure = Object.assign(new Error('terminating connection due to administrator command'), {
    code: '57P01',
    client: { password: 'database-token' },
  });

  beforeEach(() => {
    pools.length = 0;
    createDb({ host: 'abc.dsql.us-west-2.on.aws' });
  });

  it('does not throw', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() => pools[0].emit('error', failure)).not.toThrow();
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
