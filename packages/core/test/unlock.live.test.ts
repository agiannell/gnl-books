import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import { createDb, type Db } from '../src/db';
import type { DB } from '../src/schema';
import { attemptParentUnlock, LOCKOUT_DURATIONS_MS, MAX_PIN_ATTEMPTS } from '../src/unlock';

// Runs against the real cluster (DSQL_ENDPOINT) or a throwaway local Postgres with the
// migrations applied (LOCAL_PG_URL); skipped otherwise. Each test makes its own family
// and everything is removed afterwards.
const endpoint = process.env.DSQL_ENDPOINT;
const localUrl = process.env.LOCAL_PG_URL;
const WRONG = '0000';
const RIGHT = '4821';
const BURST_SIZE = 30;
const BURST_ROUNDS = 10;

// Like DSQL, repeatable read fails the second of two concurrent writes with 40001.
const localDb = (connectionString: string): Db =>
  new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString, max: BURST_SIZE, options: '-c default_transaction_isolation=repeatable\\ read' }),
    }),
  });

describe.skipIf(!endpoint && !localUrl)('attemptParentUnlock (live)', () => {
  let db: Db;
  const created: { familyId: string; sub: string }[] = [];

  async function newFamily() {
    const sub = `test-${randomUUID()}`;
    const family = await bootstrapFamily(db, { cognitoSub: sub, familyName: 'Unlock Test', parentName: 'Pat', pin: RIGHT });
    created.push({ familyId: family.id, sub });
    return family.id;
  }

  beforeAll(() => {
    // One connection per guess, so a whole burst is in flight at once.
    db = localUrl ? localDb(localUrl) : createDb({ host: endpoint!, max: BURST_SIZE });
  });

  afterAll(async () => {
    for (const { familyId, sub } of created) {
      await db.deleteFrom('accounts').where('cognito_sub', '=', sub).execute();
      await db.deleteFrom('profiles').where('family_id', '=', familyId).execute();
      await db.deleteFrom('families').where('id', '=', familyId).execute();
    }
    await db.destroy();
  });

  it('accepts the right PIN on a family that has never failed (null columns)', async () => {
    const familyId = await newFamily();
    expect(await attemptParentUnlock(db, familyId, RIGHT)).toEqual({ ok: true });
  });

  it('persists the failure count across calls, and a success resets it', async () => {
    const familyId = await newFamily();
    expect(await attemptParentUnlock(db, familyId, WRONG)).toMatchObject({ reason: 'wrong', attemptsRemaining: 4 });
    expect(await attemptParentUnlock(db, familyId, WRONG)).toMatchObject({ reason: 'wrong', attemptsRemaining: 3 });
    expect(await attemptParentUnlock(db, familyId, RIGHT)).toEqual({ ok: true });
    // Back to a full allowance.
    expect(await attemptParentUnlock(db, familyId, WRONG)).toMatchObject({ reason: 'wrong', attemptsRemaining: 4 });
  });

  it('counts every guess when they arrive at the same time', async () => {
    const familyId = await newFamily();
    const results = await Promise.all(
      Array.from({ length: MAX_PIN_ATTEMPTS }, () => attemptParentUnlock(db, familyId, WRONG)),
    );
    // If two guesses read the same count and both wrote it back, one would be
    // lost and the lock would not trigger. Instead each lands once: four
    // distinct "wrong" answers and exactly one that tripped the lock.
    const remaining = results
      .flatMap((r) => (r.ok === false && r.reason === 'wrong' ? [r.attemptsRemaining] : []))
      .sort();
    expect(remaining).toEqual([1, 2, 3, 4]);
    expect(results.filter((r) => r.ok === false && r.reason === 'locked')).toHaveLength(1);
  });

  it('counts the right PIN in a large burst in turn with the other guesses', async () => {
    let roundsUnlocked = 0;
    for (let round = 0; round < BURST_ROUNDS; round++) {
      const familyId = await newFamily();
      const pins = [...Array.from({ length: BURST_SIZE - 1 }, () => WRONG), RIGHT];
      // In the order the answers came back, which is the order the guesses were counted.
      const answers: string[] = [];
      const errorCodes: unknown[] = [];
      await Promise.all(
        pins.map((pin) =>
          attemptParentUnlock(db, familyId, pin).then(
            (result) => answers.push(result.ok ? 'ok' : result.reason),
            (error: { code?: unknown }) => errorCodes.push(error.code),
          ),
        ),
      );

      const beforeUnlock = answers.includes('ok') ? answers.slice(0, answers.indexOf('ok')) : answers;
      expect(beforeUnlock.filter((answer) => answer === 'wrong').length).toBeLessThan(MAX_PIN_ATTEMPTS);
      if (answers.includes('ok')) {
        expect(beforeUnlock).not.toContain('locked');
        roundsUnlocked++;
      }
      // Running out of retries is the only error allowed, whichever PIN it was.
      expect(errorCodes.filter((code) => code !== '40001' && code !== 'OC000')).toEqual([]);
    }
    // Sent last, the right PIN should usually find the family locked.
    expect(roundsUnlocked).toBeLessThan(BURST_ROUNDS);
  }, 120_000);

  it('refuses the right PIN while locked, then accepts it once the lock has ended', async () => {
    const familyId = await newFamily();
    const start = new Date();
    for (let i = 0; i < MAX_PIN_ATTEMPTS; i++) await attemptParentUnlock(db, familyId, WRONG, () => start);

    const during = await attemptParentUnlock(db, familyId, RIGHT, () => new Date(start.getTime() + 60_000));
    expect(during).toMatchObject({ ok: false, reason: 'locked' });

    const after = await attemptParentUnlock(db, familyId, RIGHT, () => new Date(start.getTime() + LOCKOUT_DURATIONS_MS[0]! + 1000));
    expect(after).toEqual({ ok: true });

    const row = await db.selectFrom('families').select(['failed_pin_attempts', 'pin_locked_until', 'pin_lockouts_in_a_row']).where('id', '=', familyId).executeTakeFirstOrThrow();
    expect(row).toEqual({ failed_pin_attempts: 0, pin_locked_until: null, pin_lockouts_in_a_row: 0 });
  });

  it('remembers a lockout, so the next one lasts longer', async () => {
    const familyId = await newFamily();
    const start = new Date();
    for (let i = 0; i < MAX_PIN_ATTEMPTS; i++) await attemptParentUnlock(db, familyId, WRONG, () => start);

    const later = new Date(start.getTime() + LOCKOUT_DURATIONS_MS[0]! + 1000);
    for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) await attemptParentUnlock(db, familyId, WRONG, () => later);
    const second = await attemptParentUnlock(db, familyId, WRONG, () => later);

    expect(second).toEqual({ ok: false, reason: 'locked', until: new Date(later.getTime() + LOCKOUT_DURATIONS_MS[1]!) });
  });

  it('reports an unknown family as an error, not as a wrong PIN', async () => {
    await expect(attemptParentUnlock(db, randomUUID(), RIGHT)).rejects.toThrow('Family not found');
  });
});
