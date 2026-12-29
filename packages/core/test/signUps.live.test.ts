import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { SIGN_UPS_PER_HOUR, takeSignUpPlace } from '../src/signUps';
import { localUrl, openLiveDatabase } from './liveDatabase';

// Local Postgres only: the count belongs to everyone, so on the cluster these would wipe and fill the real one.
describe.skipIf(!localUrl)('takeSignUpPlace (live)', () => {
  const AT_ONCE = 40;
  let db: Db;

  beforeAll(() => {
    db = openLiveDatabase(AT_ONCE);
  });
  beforeEach(async () => {
    await db.deleteFrom('sign_up_hours').execute();
  });
  afterAll(async () => {
    await db.deleteFrom('sign_up_hours').execute();
    await db.destroy();
  });

  const rows = () => db.selectFrom('sign_up_hours').selectAll().orderBy('hour').execute();
  const takeAtOnce = async () => {
    const answers = await Promise.all(Array.from({ length: AT_ONCE }, () => takeSignUpPlace(db)));
    return answers.filter(Boolean).length;
  };
  const insertHour = (hoursAgo: number, taken: number) =>
    db
      .insertInto('sign_up_hours')
      .values({
        hour: sql<Date>`date_trunc('hour', now() at time zone 'utc') at time zone 'utc' - make_interval(hours => ${hoursAgo})`,
        taken,
      })
      .execute();

  it('gives the 20th sign-up of an hour a place, and not the 21st', async () => {
    await insertHour(0, SIGN_UPS_PER_HOUR - 1);

    expect(await takeSignUpPlace(db)).toBe(true);
    expect(await takeSignUpPlace(db)).toBe(false);
    expect((await rows()).map((row) => row.taken)).toEqual([20]);
  });

  it('starts again in a new hour', async () => {
    await insertHour(1, SIGN_UPS_PER_HOUR);

    expect(await takeSignUpPlace(db)).toBe(true);
    expect((await rows()).map((row) => row.taken)).toEqual([20, 1]);
  });

  it('counts by the UTC hour, whatever time zone the session is in', async () => {
    const oneConnection = openLiveDatabase(1);
    try {
      // Half an hour off UTC, so a local hour would not start on a UTC one.
      await sql`set time zone 'Asia/Kolkata'`.execute(oneConnection);
      await takeSignUpPlace(oneConnection);
    } finally {
      await oneConnection.destroy();
    }

    const { rows: found } = await sql<{ current: boolean }>`
      select hour = date_trunc('hour', now() at time zone 'utc') at time zone 'utc' as current
      from sign_up_hours`.execute(db);
    expect(found).toEqual([{ current: true }]);
  });

  it('gives exactly 20 places when 40 ask at once, and counts them', async () => {
    expect(await takeAtOnce()).toBe(SIGN_UPS_PER_HOUR);
    expect((await rows()).map((row) => row.taken)).toEqual([SIGN_UPS_PER_HOUR]);
  });

  it('gives no more than what is left when 40 ask for the last places', async () => {
    await insertHour(0, SIGN_UPS_PER_HOUR - 3);

    const given = await takeAtOnce();

    expect(given).toBeLessThanOrEqual(3);
    expect((await rows()).map((row) => row.taken)).toEqual([SIGN_UPS_PER_HOUR - 3 + given]);
  });

  it('counts a sign-up once when its first try ends in 23505', async () => {
    let failed = false;
    const failingOnce = db.withPlugin({
      transformQuery: ({ node }) => node,
      async transformResult({ result }) {
        if (failed) return result;
        failed = true;
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      },
    });

    expect(await takeSignUpPlace(failingOnce)).toBe(true);
    expect((await rows()).map((row) => row.taken)).toEqual([1]);
  });

  it('removes the hours more than a day old, and keeps the rest', async () => {
    await insertHour(25, 3);
    await insertHour(23, 4);

    await takeSignUpPlace(db);

    expect((await rows()).map((row) => row.taken)).toEqual([4, 1]);
  });
});
