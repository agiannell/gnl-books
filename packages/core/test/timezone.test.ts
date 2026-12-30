import {
  type CompiledQuery,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from 'kysely';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { DEFAULT_TIMEZONE, InvalidTimezoneError, setFamilyTimezone, TIMEZONES } from '../src/families';
import { getFamilyToday } from '../src/shelf';

// The name is checked before the database is asked, so these need no database: a Db that fails
// the test if it is touched.
const untouched = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error('the database was asked');
    },
  },
) as unknown as Db;

/** A database that records every query, answers each with `rows`, and fails any matching `failOn`. */
function fakeDb(
  failOn?: { match: RegExp; error: Error; times?: number },
  rows: (query: CompiledQuery) => object[] = () => [],
) {
  const queries: CompiledQuery[] = [];
  const log: string[] = [];
  let failuresLeft = failOn?.times ?? Infinity;
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        executeQuery: async (query: CompiledQuery) => {
          queries.push(query);
          log.push(query.sql.split(' ')[0]!);
          if (failOn?.match.test(query.sql) && failuresLeft-- > 0) throw failOn.error;
          return { rows: rows(query) as never[] };
        },
        streamQuery: async function* () {},
      };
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
  return { db, queries, log };
}

describe('the zones a family can choose', () => {
  it('lists real IANA names, UTC and the default, with no repeats, in order', () => {
    expect(TIMEZONES).toContain('UTC');
    expect(TIMEZONES).toContain(DEFAULT_TIMEZONE);
    expect(TIMEZONES).toContain('Pacific/Kiritimati');
    expect(new Set(TIMEZONES).size).toBe(TIMEZONES.length);
    expect([...TIMEZONES]).toEqual([...TIMEZONES].sort());
    expect(TIMEZONES.length).toBeGreaterThan(300);
  });

  it('holds no loose forms the database would take', () => {
    for (const zone of ['EST', 'PST8PDT', 'GMT+5', '+05']) expect(TIMEZONES).not.toContain(zone);
    expect(TIMEZONES.every((zone) => zone === 'UTC' || zone.includes('/'))).toBe(true);
  });

  it.each(['', 'Mars/Phobos', 'america/chicago', 'EST', ' UTC', 'UTC '])(
    'refuses %j before asking the database',
    async (zone) => {
      await expect(setFamilyTimezone(untouched, 'f-1', zone)).rejects.toBeInstanceOf(InvalidTimezoneError);
    },
  );
});

describe('getFamilyToday', () => {
  const answering = (timezone: string | null) =>
    fakeDb(undefined, (query) => (/from "families"/.test(query.sql) ? [{ timezone }] : [{ today: '2027-01-01' }]));

  it('asks the database for the date in the family’s zone', async () => {
    const { db, queries } = answering('Pacific/Auckland');
    expect(await getFamilyToday(db, 'f-1')).toBe('2027-01-01');
    expect(queries[0]!.parameters).toEqual(['f-1']);
    expect(queries[1]!.sql).toMatch(/now\(\) at time zone/);
    expect(queries[1]!.parameters).toEqual(['Pacific/Auckland']);
  });

  it('uses the default zone for a family that has not chosen one', async () => {
    const { db, queries } = answering(null);
    await getFamilyToday(db, 'f-1');
    expect(queries[1]!.parameters).toEqual([DEFAULT_TIMEZONE]);
  });
});

describe('setFamilyTimezone', () => {
  it('checks the zone with the database, then saves it for that family', async () => {
    const { db, queries } = fakeDb();
    await setFamilyTimezone(db, 'f-1', 'Europe/Paris');
    expect(queries).toHaveLength(2);
    expect(queries[0]!.sql).toMatch(/at time zone/);
    expect(queries[0]!.parameters).toEqual(['Europe/Paris']);
    expect(queries[1]!.sql).toMatch(/update "families" set "timezone" = \$1 where "id" = \$2/);
    expect(queries[1]!.parameters).toEqual(['Europe/Paris', 'f-1']);
  });

  it('saves nothing when the database does not recognise a zone the list allowed', async () => {
    const { db, queries } = fakeDb({
      match: /at time zone/,
      error: Object.assign(new Error('time zone not recognized'), { code: '22023' }),
    });
    await expect(setFamilyTimezone(db, 'f-1', 'Europe/Paris')).rejects.toBeInstanceOf(InvalidTimezoneError);
    expect(queries.some((q) => /update/.test(q.sql))).toBe(false);
  });

  it('lets any other database failure through as it is, and saves nothing', async () => {
    const boom = Object.assign(new Error('connection lost'), { code: '08006' });
    const { db, queries } = fakeDb({ match: /at time zone/, error: boom });
    await expect(setFamilyTimezone(db, 'f-1', 'Europe/Paris')).rejects.toBe(boom);
    expect(queries.some((q) => /update/.test(q.sql))).toBe(false);
  });

  it('saves in a transaction that leaves the zone check outside', async () => {
    const { db, log } = fakeDb();
    await setFamilyTimezone(db, 'f-1', 'Europe/Paris');
    expect(log).toEqual(['select', 'BEGIN', 'update', 'COMMIT']);
  });

  it('tries the save again after a write conflict', async () => {
    const conflict = Object.assign(new Error('conflict'), { code: 'OC000' });
    const { db, log } = fakeDb({ match: /update/, error: conflict, times: 1 });
    await setFamilyTimezone(db, 'f-1', 'Europe/Paris');
    expect(log).toEqual(['select', 'BEGIN', 'update', 'ROLLBACK', 'BEGIN', 'update', 'COMMIT']);
  });

  it('gives up on a save error that is not a conflict', async () => {
    const boom = Object.assign(new Error('connection lost'), { code: '08006' });
    const { db, log } = fakeDb({ match: /update/, error: boom });
    await expect(setFamilyTimezone(db, 'f-1', 'Europe/Paris')).rejects.toBe(boom);
    expect(log).toEqual(['select', 'BEGIN', 'update', 'ROLLBACK']);
  });
});
