import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import type { Db } from '../src/db';
import { backfillAccountEmail } from '../src/families';
import {
  approveJoinRequest,
  countJoinRequests,
  denyJoinRequest,
  findJoinRequestExpiry,
  listJoinRequests,
  MAX_PENDING_REQUESTS,
  MAX_REQUESTS_PER_DAY,
  requestToJoin,
  TooManyJoinRequestsError,
  wasJoinRequestDenied,
} from '../src/joinRequests';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

// Runs against a real database, so it only runs when one is named: DSQL_ENDPOINT
// (with AWS credentials and AWS_REGION) for the cluster, or LOCAL_PG_URL for a
// throwaway local Postgres that has the migrations applied. Every row it makes
// is removed afterwards.

describe.skipIf(!endpoint && !localUrl)('join requests (live)', () => {
  let db: Db;
  const families: string[] = [];
  const subs: string[] = [];

  beforeAll(() => {
    db = openLiveDatabase(localUrl ? 10 : 3);
  });

  afterAll(async () => {
    if (subs.length) {
      await db.deleteFrom('join_askers').where('cognito_sub', 'in', subs).execute();
      await db.deleteFrom('join_attempts').where('cognito_sub', 'in', subs).execute();
      await db.deleteFrom('join_requests').where('cognito_sub', 'in', subs).execute();
      await db.deleteFrom('accounts').where('cognito_sub', 'in', subs).execute();
    }
    if (families.length) {
      await db.deleteFrom('join_requests').where('family_id', 'in', families).execute();
      await db.deleteFrom('accounts').where('family_id', 'in', families).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', families).execute();
      await db.deleteFrom('families').where('id', 'in', families).execute();
    }
    await db.destroy();
  }, 60_000);

  /** A family with one parent account whose email is unique to this test. */
  async function newFamily() {
    const sub = randomUUID();
    const email = `parent-${sub}@example.test`;
    subs.push(sub);
    const family = await bootstrapFamily(db, {
      cognitoSub: sub,
      email,
      familyName: 'Join test',
      parentName: 'P',
      pin: '1234',
    });
    families.push(family.id);
    return { familyId: family.id, sub, email };
  }

  /** A signed-in stranger who has no family. */
  function newStranger() {
    const sub = randomUUID();
    subs.push(sub);
    return { sub, email: `stranger-${sub}@example.test` };
  }

  const requestsFor = (familyId: string) => listJoinRequests(db, familyId);
  const accountFamily = async (sub: string) =>
    (await db.selectFrom('accounts').select('family_id').where('cognito_sub', '=', sub).executeTakeFirst())?.family_id;

  describe('asking', () => {
    it('records a request against the family of the parent whose email was named', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      expect(await requestsFor(parent.familyId)).toEqual([
        { id: expect.any(String), email: stranger.email, requestedAt: expect.any(Date), expiresAt: expect.any(Date) },
      ]);
    });

    it('matches the parent’s email without regard to case or surrounding spaces, and stores the requester’s the same way', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, {
        cognitoSub: stranger.sub,
        email: `  ${stranger.email.toUpperCase()} `,
        parentEmail: `  ${parent.email.toUpperCase()}  `,
      });
      expect((await requestsFor(parent.familyId)).map((r) => r.email)).toEqual([stranger.email]);
    });

    it('stores the parent’s email lower-cased when the family is made', async () => {
      const sub = randomUUID();
      subs.push(sub);
      const family = await bootstrapFamily(db, {
        cognitoSub: sub,
        email: `Mixed-${sub}@Example.TEST`,
        familyName: 'Case',
        parentName: 'P',
        pin: '1234',
      });
      families.push(family.id);
      const row = await db
        .selectFrom('accounts')
        .select('email')
        .where('cognito_sub', '=', sub)
        .executeTakeFirstOrThrow();
      expect(row.email).toBe(`mixed-${sub}@example.test`);
    });

    it('says nothing, and records nothing, for an email that belongs to no family', async () => {
      const stranger = newStranger();
      await expect(
        requestToJoin(db, {
          cognitoSub: stranger.sub,
          email: stranger.email,
          parentEmail: `nobody-${randomUUID()}@example.test`,
        }),
      ).resolves.toBeUndefined();
      const rows = await db.selectFrom('join_requests').select('id').where('cognito_sub', '=', stranger.sub).execute();
      expect(rows).toEqual([]);
    });

    it('gives the same result for a real and a made-up email, so nobody can probe for families', async () => {
      const parent = await newFamily();
      const a = newStranger();
      const b = newStranger();
      const real = await requestToJoin(db, { cognitoSub: a.sub, email: a.email, parentEmail: parent.email });
      const fake = await requestToJoin(db, {
        cognitoSub: b.sub,
        email: b.email,
        parentEmail: `nobody-${randomUUID()}@example.test`,
      });
      expect(real).toEqual(fake);
    });

    it('keeps one request per user: a new one replaces the old, even if the new email is unknown', async () => {
      const first = await newFamily();
      const second = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: first.email });
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: second.email });
      expect(await requestsFor(first.familyId)).toEqual([]);
      expect(await requestsFor(second.familyId)).toHaveLength(1);

      await requestToJoin(db, {
        cognitoSub: stranger.sub,
        email: stranger.email,
        parentEmail: `nobody-${randomUUID()}@example.test`,
      });
      expect(await requestsFor(second.familyId)).toEqual([]);
    });

    it(`ignores requests beyond ${MAX_PENDING_REQUESTS} open ones, and lets an expired one free its place`, async () => {
      const parent = await newFamily();
      const strangers = Array.from({ length: MAX_PENDING_REQUESTS + 1 }, newStranger);
      for (const s of strangers)
        await requestToJoin(db, { cognitoSub: s.sub, email: s.email, parentEmail: parent.email });
      const open = await requestsFor(parent.familyId);
      expect(open).toHaveLength(MAX_PENDING_REQUESTS);
      expect(open.map((r) => r.email)).not.toContain(strangers[MAX_PENDING_REQUESTS].email);

      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('cognito_sub', '=', strangers[0].sub)
        .execute();
      await requestToJoin(db, {
        cognitoSub: strangers[MAX_PENDING_REQUESTS].sub,
        email: strangers[MAX_PENDING_REQUESTS].email,
        parentEmail: parent.email,
      });
      const after = (await requestsFor(parent.familyId)).map((r) => r.email);
      expect(after).toHaveLength(MAX_PENDING_REQUESTS);
      expect(after).toContain(strangers[MAX_PENDING_REQUESTS].email);
      expect(after).not.toContain(strangers[0].email);
    });
  });

  describe('when two accounts have the same email', () => {
    async function addAccount(sub: string, email: string, createdAt: Date) {
      const { familyId } = await newFamily();
      subs.push(sub);
      await db
        .insertInto('accounts')
        .values({ cognito_sub: sub, family_id: familyId, email, created_at: createdAt })
        .execute();
      return familyId;
    }

    async function askByEmail(email: string) {
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: email });
    }

    it.each(['older', 'newer'] as const)(
      'asks the newer account’s family, with the %s one stored first',
      async (first) => {
        const email = `shared-${randomUUID()}@example.test`;
        // The older one has the lower id, so that the tie-break alone would pick it.
        const [lower, higher] = [randomUUID(), randomUUID()].sort();
        const older = { sub: lower, createdAt: new Date('2026-01-01T00:00:00Z') };
        const newer = { sub: higher, createdAt: new Date('2026-02-01T00:00:00Z') };
        const familyOf = new Map<string, string>();
        for (const account of first === 'older' ? [older, newer] : [newer, older])
          familyOf.set(account.sub, await addAccount(account.sub, email, account.createdAt));

        await askByEmail(email);

        expect(await requestsFor(familyOf.get(newer.sub)!)).toHaveLength(1);
        expect(await requestsFor(familyOf.get(older.sub)!)).toEqual([]);
      },
    );

    it.each(['lower', 'higher'] as const)(
      'asks the lower id’s family when both were made at once, with the %s id stored first',
      async (first) => {
        const email = `shared-${randomUUID()}@example.test`;
        const createdAt = new Date('2026-01-01T00:00:00Z');
        const [lower, higher] = [randomUUID(), randomUUID()].sort();
        const familyOf = new Map<string, string>();
        for (const sub of first === 'lower' ? [lower, higher] : [higher, lower])
          familyOf.set(sub, await addAccount(sub, email, createdAt));

        await askByEmail(email);

        expect(await requestsFor(familyOf.get(lower)!)).toHaveLength(1);
        expect(await requestsFor(familyOf.get(higher)!)).toEqual([]);
      },
    );
  });

  describe('listing', () => {
    it('shows only this family’s requests, oldest first, and not expired ones', async () => {
      const parent = await newFamily();
      const other = await newFamily();
      const [a, b, c] = [newStranger(), newStranger(), newStranger()];
      await requestToJoin(db, { cognitoSub: a.sub, email: a.email, parentEmail: parent.email });
      await requestToJoin(db, { cognitoSub: b.sub, email: b.email, parentEmail: parent.email });
      await requestToJoin(db, { cognitoSub: c.sub, email: c.email, parentEmail: other.email });
      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '1 hour'` })
        .where('cognito_sub', '=', b.sub)
        .execute();

      expect((await requestsFor(parent.familyId)).map((r) => r.email)).toEqual([b.email, a.email]);

      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('cognito_sub', '=', b.sub)
        .execute();
      expect((await requestsFor(parent.familyId)).map((r) => r.email)).toEqual([a.email]);
    });

    it('counts what it lists: not denied, expired or another family’s requests', async () => {
      const parent = await newFamily();
      const other = await newFamily();
      const [open, expired, denied, elsewhere] = [newStranger(), newStranger(), newStranger(), newStranger()];
      for (const who of [open, expired, denied]) {
        await requestToJoin(db, { cognitoSub: who.sub, email: who.email, parentEmail: parent.email });
      }
      await requestToJoin(db, { cognitoSub: elsewhere.sub, email: elsewhere.email, parentEmail: other.email });
      expect(await countJoinRequests(db, parent.familyId)).toBe(3);

      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('cognito_sub', '=', expired.sub)
        .execute();
      const refused = (await requestsFor(parent.familyId)).find((r) => r.email === denied.email)!;
      await denyJoinRequest(db, parent.familyId, refused.id);

      expect((await requestsFor(parent.familyId)).map((r) => r.email)).toEqual([open.email]);
      expect(await countJoinRequests(db, parent.familyId)).toBe(1);
    });

    it('says each request runs out 7 days after it was made, as the person asking is told', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });

      const [request] = await requestsFor(parent.familyId);

      expect(request!.expiresAt.getTime() - request!.requestedAt.getTime()).toBe(7 * 86_400_000);
      expect(
        Math.abs(request!.expiresAt.getTime() - (await findJoinRequestExpiry(db, stranger.sub))!.getTime()),
      ).toBeLessThan(1000);
    });
  });

  describe('answering', () => {
    it('approving gives the requester an account in the family, with their email, and removes the request', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);

      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(true);
      expect(await accountFamily(stranger.sub)).toBe(parent.familyId);
      const account = await db
        .selectFrom('accounts')
        .select('email')
        .where('cognito_sub', '=', stranger.sub)
        .executeTakeFirstOrThrow();
      expect(account.email).toBe(stranger.email);
      expect(await requestsFor(parent.familyId)).toEqual([]);
    });

    it('cannot be approved twice', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(true);
      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(false);
    });

    it('will not approve, or deny, another family’s request', async () => {
      const parent = await newFamily();
      const outsider = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);

      expect(await approveJoinRequest(db, outsider.familyId, request.id)).toBe(false);
      expect(await denyJoinRequest(db, outsider.familyId, request.id)).toBe(false);
      expect(await accountFamily(stranger.sub)).toBeUndefined();
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it('will not approve an expired request', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('id', '=', request.id)
        .execute();
      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(false);
      expect(await accountFamily(stranger.sub)).toBeUndefined();
    });

    it.each(['not-a-uuid', '', "' or 1=1 --"])('treats a malformed id (%j) as not found', async (id) => {
      const parent = await newFamily();
      expect(await approveJoinRequest(db, parent.familyId, id)).toBe(false);
      expect(await denyJoinRequest(db, parent.familyId, id)).toBe(false);
    });

    it('denying takes the request off the family’s list and gives no account', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      expect(await denyJoinRequest(db, parent.familyId, request.id)).toBe(true);
      expect(await requestsFor(parent.familyId)).toEqual([]);
      expect(await accountFamily(stranger.sub)).toBeUndefined();
      expect(await denyJoinRequest(db, parent.familyId, request.id)).toBe(false);
    });

    it('does not move someone who made their own family meanwhile, and just clears the request', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      // An account appears without going through bootstrap, which would have withdrawn the request.
      const own = await newFamily();
      await db.insertInto('accounts').values({ cognito_sub: stranger.sub, family_id: own.familyId }).execute();

      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(false);
      expect(await accountFamily(stranger.sub)).toBe(own.familyId);
      expect(await requestsFor(parent.familyId)).toEqual([]);
    });
  });

  describe('being told a request was denied', () => {
    /** A request that a parent has turned down. */
    async function denied() {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      await denyJoinRequest(db, parent.familyId, request.id);
      return { parent, stranger, request };
    }
    const wasDenied = (sub: string) => wasJoinRequestDenied(db, sub);

    it('is true once a parent has denied the request', async () => {
      const { stranger } = await denied();
      expect(await wasDenied(stranger.sub)).toBe(true);
    });

    // What keeps asking from being a way to find out which emails belong to families: only a parent
    // actually answering changes what the requester can see.
    it('is false when nothing has been answered: no request, an unknown email, or one still open', async () => {
      const parent = await newFamily();
      const none = newStranger();
      const unknown = newStranger();
      const open = newStranger();
      await requestToJoin(db, {
        cognitoSub: unknown.sub,
        email: unknown.email,
        parentEmail: `nobody-${randomUUID()}@example.test`,
      });
      await requestToJoin(db, { cognitoSub: open.sub, email: open.email, parentEmail: parent.email });
      expect([await wasDenied(none.sub), await wasDenied(unknown.sub), await wasDenied(open.sub)]).toEqual([
        false,
        false,
        false,
      ]);
    });

    it('is false for someone else, and for the person who was approved', async () => {
      const { stranger } = await denied();
      expect(await wasDenied(newStranger().sub)).toBe(false);

      const parent = await newFamily();
      const approved = newStranger();
      await requestToJoin(db, { cognitoSub: approved.sub, email: approved.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      await approveJoinRequest(db, parent.familyId, request.id);
      expect(await wasDenied(approved.sub)).toBe(false);
      expect(await wasDenied(stranger.sub)).toBe(true);
    });

    it('is cleared when they ask again after the wait, and the new request is open', async () => {
      const { parent, stranger } = await denied();
      await db
        .updateTable('join_attempts')
        .set({ denied_at: sql<Date>`now() - interval '8 days'` })
        .where('cognito_sub', '=', stranger.sub)
        .execute();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      expect(await wasDenied(stranger.sub)).toBe(false);
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it('is cleared when they ask someone else, even an unknown email', async () => {
      const { stranger } = await denied();
      await requestToJoin(db, {
        cognitoSub: stranger.sub,
        email: stranger.email,
        parentEmail: `nobody-${randomUUID()}@example.test`,
      });
      expect(await wasDenied(stranger.sub)).toBe(false);
    });

    it('is cleared when they set up their own family', async () => {
      const { stranger } = await denied();
      const own = await bootstrapFamily(db, {
        cognitoSub: stranger.sub,
        email: stranger.email,
        familyName: 'Mine',
        parentName: 'S',
        pin: '1234',
      });
      families.push(own.id);
      expect(await wasDenied(stranger.sub)).toBe(false);
    });

    it('lasts 7 days from the denial, not from when they asked', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      // Asked six days ago, denied just now: still shown, because the clock restarted at the denial.
      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '6 days'` })
        .where('cognito_sub', '=', stranger.sub)
        .execute();
      const [request] = await requestsFor(parent.familyId);
      await denyJoinRequest(db, parent.familyId, request.id);
      expect(await wasDenied(stranger.sub)).toBe(true);
      // Six days old would still be alive, so check the clock itself: it was restarted at the denial.
      const { age } = await sql<{
        age: string;
      }>`select extract(epoch from now() - created_at)::text as age from join_requests where cognito_sub = ${stranger.sub}`
        .execute(db)
        .then((r) => r.rows[0]!);
      expect(Number(age)).toBeLessThan(60);

      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('cognito_sub', '=', stranger.sub)
        .execute();
      expect(await wasDenied(stranger.sub)).toBe(false);
    });

    it('cannot be approved afterwards, or denied again', async () => {
      const { parent, stranger, request } = await denied();
      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(false);
      expect(await denyJoinRequest(db, parent.familyId, request.id)).toBe(false);
      expect(await accountFamily(stranger.sub)).toBeUndefined();
    });

    it('does not count towards the family’s open requests', async () => {
      const parent = await newFamily();
      const strangers = Array.from({ length: MAX_PENDING_REQUESTS }, newStranger);
      for (const s of strangers)
        await requestToJoin(db, { cognitoSub: s.sub, email: s.email, parentEmail: parent.email });
      for (const r of await requestsFor(parent.familyId)) await denyJoinRequest(db, parent.familyId, r.id);
      expect(await requestsFor(parent.familyId)).toEqual([]);

      const late = newStranger();
      await requestToJoin(db, { cognitoSub: late.sub, email: late.email, parentEmail: parent.email });
      expect((await requestsFor(parent.familyId)).map((r) => r.email)).toEqual([late.email]);
    });

    it('will not deny a request that has already expired', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      const [request] = await requestsFor(parent.familyId);
      await db
        .updateTable('join_requests')
        .set({ created_at: sql<Date>`now() - interval '8 days'` })
        .where('id', '=', request.id)
        .execute();
      expect(await denyJoinRequest(db, parent.familyId, request.id)).toBe(false);
      expect(await wasDenied(stranger.sub)).toBe(false);
    });
  });

  describe('limits', () => {
    type Stranger = ReturnType<typeof newStranger>;
    const ask = (who: Stranger, parentEmail: string, database: Db = db) =>
      requestToJoin(database, { cognitoSub: who.sub, email: who.email, parentEmail });
    const unknownEmail = () => `nobody-${randomUUID()}@example.test`;

    async function askAndDeny(who: Stranger, parent: { familyId: string; email: string }) {
      await ask(who, parent.email);
      const [request] = await requestsFor(parent.familyId);
      await denyJoinRequest(db, parent.familyId, request.id);
    }

    async function askUpToTheLimit(who: Stranger) {
      for (let i = 0; i < MAX_REQUESTS_PER_DAY; i++) await ask(who, unknownEmail());
    }

    const attemptsBy = (who: Stranger) =>
      db.selectFrom('join_attempts').selectAll().where('cognito_sub', '=', who.sub).execute();

    async function backdate(who: Stranger, column: 'created_at' | 'denied_at', age: string) {
      await db
        .updateTable('join_attempts')
        .set({ [column]: sql<Date>`now() - ${age}::interval` })
        .where('cognito_sub', '=', who.sub)
        .where(column, 'is not', null)
        .execute();
    }

    function conflictingOnce(): Db {
      let conflicted = false;
      return {
        transaction: () => ({
          execute: <T>(work: (trx: Db) => Promise<T>) =>
            db.transaction().execute(async (trx) => {
              const result = await work(trx);
              if (!conflicted) {
                conflicted = true;
                throw Object.assign(new Error('conflict'), { code: '40001' });
              }
              return result;
            }),
        }),
      } as unknown as Db;
    }

    it('drops a request to the family that denied this person', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await askAndDeny(stranger, parent);
      await expect(ask(stranger, parent.email)).resolves.toBeUndefined();
      expect(await requestsFor(parent.familyId)).toEqual([]);
    });

    it('still drops it after they have asked someone else in between', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await askAndDeny(stranger, parent);
      await ask(stranger, unknownEmail());
      await ask(stranger, parent.email);
      expect(await requestsFor(parent.familyId)).toEqual([]);
    });

    it('lets another family, and another person, be asked as before', async () => {
      const [parent, other] = [await newFamily(), await newFamily()];
      const [denied, someoneElse] = [newStranger(), newStranger()];
      await askAndDeny(denied, parent);
      await ask(denied, other.email);
      await ask(someoneElse, parent.email);
      expect(await requestsFor(other.familyId)).toHaveLength(1);
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it.each([
      ['6 days 23 hours', 0],
      ['7 days 1 minute', 1],
    ])('counts the wait from the denial: %s after it, %i requests get through', async (age, through) => {
      const parent = await newFamily();
      const stranger = newStranger();
      await askAndDeny(stranger, parent);
      await backdate(stranger, 'created_at', '8 days');
      await backdate(stranger, 'denied_at', age);
      await ask(stranger, parent.email);
      expect(await requestsFor(parent.familyId)).toHaveLength(through);
    });

    it('holds for a denied request that was made before attempts were recorded', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await ask(stranger, parent.email);
      await db.deleteFrom('join_attempts').where('cognito_sub', '=', stranger.sub).execute();
      const [request] = await requestsFor(parent.familyId);
      await denyJoinRequest(db, parent.familyId, request.id);
      await ask(stranger, parent.email);
      expect(await requestsFor(parent.familyId)).toEqual([]);
    });

    it('answers the same, and clears the declined flag, for an unknown email, another family and the one that denied', async () => {
      const [parent, other] = [await newFamily(), await newFamily()];
      const outcomes = [];
      for (const email of [unknownEmail(), other.email, parent.email]) {
        const stranger = newStranger();
        await askAndDeny(stranger, parent);
        const answer = await ask(stranger, email);
        outcomes.push({ answer, denied: await wasJoinRequestDenied(db, stranger.sub) });
      }
      expect(outcomes).toEqual(Array(3).fill({ answer: undefined, denied: false }));
    });

    it(`takes ${MAX_REQUESTS_PER_DAY} requests in a day and refuses the next`, async () => {
      const stranger = newStranger();
      await askUpToTheLimit(stranger);
      await expect(ask(stranger, unknownEmail())).rejects.toBeInstanceOf(TooManyJoinRequestsError);
      expect(await attemptsBy(stranger)).toHaveLength(MAX_REQUESTS_PER_DAY);
    });

    it('counts requests that were recorded, unknown or dropped alike', async () => {
      const [parent, other] = [await newFamily(), await newFamily()];
      const stranger = newStranger();
      await askAndDeny(stranger, parent);
      await ask(stranger, parent.email);
      await ask(stranger, unknownEmail());
      for (let i = 3; i < MAX_REQUESTS_PER_DAY; i++) await ask(stranger, other.email);
      await expect(ask(stranger, other.email)).rejects.toBeInstanceOf(TooManyJoinRequestsError);
    });

    it('changes nothing when it refuses: the open request stays', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      for (let i = 1; i < MAX_REQUESTS_PER_DAY; i++) await ask(stranger, unknownEmail());
      await ask(stranger, parent.email);
      await expect(ask(stranger, unknownEmail())).rejects.toBeInstanceOf(TooManyJoinRequestsError);
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it.each([
      ['23 hours 59 minutes', false],
      ['24 hours 1 minute', true],
    ])('counts a request for 24 hours: %s later, another is taken is %s', async (age, taken) => {
      const stranger = newStranger();
      await askUpToTheLimit(stranger);
      await backdate(stranger, 'created_at', age);
      const refusal = await ask(stranger, unknownEmail()).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refusal === null).toBe(taken);
    });

    it('holds the daily limit for requests one person sends at the same moment', async () => {
      const [parent, other] = [await newFamily(), await newFamily()];
      const returning = newStranger();
      await askAndDeny(returning, parent);
      await backdate(returning, 'created_at', '2 days');

      const outcomes = [];
      for (const [who, email] of [
        [newStranger(), unknownEmail()],
        [newStranger(), other.email],
        [returning, parent.email],
      ] as const) {
        const before = (await attemptsBy(who)).length;
        const answers = await Promise.all(
          Array.from({ length: MAX_REQUESTS_PER_DAY + 3 }, () =>
            ask(who, email).then(
              () => 'taken',
              (error: unknown) => (error instanceof TooManyJoinRequestsError ? 'refused' : String(error)),
            ),
          ),
        );
        outcomes.push({ answers: answers.sort(), recorded: (await attemptsBy(who)).length - before });
      }

      const expected = {
        answers: [...Array(3).fill('refused'), ...Array(MAX_REQUESTS_PER_DAY).fill('taken')],
        recorded: MAX_REQUESTS_PER_DAY,
      };
      expect(outcomes).toEqual([expected, expected, expected]);
    });

    it('does not stop someone at the limit being approved, or making their own family', async () => {
      const parent = await newFamily();
      const [approved, founder] = [newStranger(), newStranger()];
      for (let i = 1; i < MAX_REQUESTS_PER_DAY; i++) await ask(approved, unknownEmail());
      await ask(approved, parent.email);
      const [request] = await requestsFor(parent.familyId);
      expect(await approveJoinRequest(db, parent.familyId, request.id)).toBe(true);

      await askUpToTheLimit(founder);
      const own = await bootstrapFamily(db, {
        cognitoSub: founder.sub,
        email: founder.email,
        familyName: 'Mine',
        parentName: 'F',
        pin: '1234',
      });
      families.push(own.id);
      expect(await accountFamily(founder.sub)).toBe(own.id);
    });

    it('removes the asker’s attempts, and the named family’s, once they are too old to matter', async () => {
      const parent = await newFamily();
      const [asker, earlier, bystander] = [newStranger(), newStranger(), newStranger()];
      await ask(asker, unknownEmail());
      await ask(earlier, parent.email);
      await ask(bystander, unknownEmail());
      for (const who of [asker, earlier, bystander]) await backdate(who, 'created_at', '8 days');

      await ask(asker, parent.email);
      expect(await attemptsBy(asker)).toHaveLength(1);
      expect(await attemptsBy(earlier)).toEqual([]);
      expect(await attemptsBy(bystander)).toHaveLength(1);
    });

    it('records one attempt and one request when the transaction runs twice', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await ask(stranger, parent.email, conflictingOnce());
      expect(await attemptsBy(stranger)).toHaveLength(1);
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it('records one denial when the transaction runs twice', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await ask(stranger, parent.email);
      const [request] = await requestsFor(parent.familyId);
      expect(await denyJoinRequest(conflictingOnce(), parent.familyId, request.id)).toBe(true);
      expect(await attemptsBy(stranger)).toEqual([expect.objectContaining({ denied_at: expect.any(Date) })]);
    });
  });

  describe('when a request runs out', () => {
    type Stranger = ReturnType<typeof newStranger>;
    type Parent = Awaited<ReturnType<typeof newFamily>>;
    const ask = (who: Stranger, parentEmail: string) =>
      requestToJoin(db, { cognitoSub: who.sub, email: who.email, parentEmail });
    const unknownEmail = () => `nobody-${randomUUID()}@example.test`;
    const daysFromNow = (expiry: Date | null) => expiry && Math.round((expiry.getTime() - Date.now()) / 86_400_000);
    const waiting = async (who: Stranger) => daysFromNow(await findJoinRequestExpiry(db, who.sub));

    async function answerNewest(who: Stranger, parent: Parent) {
      const request = (await requestsFor(parent.familyId)).find((r) => r.email === who.email)!;
      expect(await denyJoinRequest(db, parent.familyId, request.id)).toBe(true);
    }

    async function age(who: Stranger, interval: string) {
      for (const table of ['join_attempts', 'join_requests'] as const) {
        await db
          .updateTable(table)
          .set({
            created_at: sql<Date>`created_at - ${interval}::interval`,
            denied_at: sql<Date>`denied_at - ${interval}::interval`,
          })
          .where('cognito_sub', '=', who.sub)
          .execute();
      }
    }

    async function fourWhoAsked() {
      const [open, full, denying] = [await newFamily(), await newFamily(), await newFamily()];
      for (let i = 0; i < MAX_PENDING_REQUESTS; i++) await ask(newStranger(), full.email);
      const [real, unknown, crowdedOut, deniedBefore] = [newStranger(), newStranger(), newStranger(), newStranger()];
      await ask(deniedBefore, denying.email);
      await answerNewest(deniedBefore, denying);

      const askAll = async () => {
        await ask(real, open.email);
        await ask(unknown, unknownEmail());
        await ask(crowdedOut, full.email);
        await ask(deniedBefore, denying.email);
      };
      await askAll();
      const everyone = [real, unknown, crowdedOut, deniedBefore];
      const answers = () => Promise.all(everyone.map(waiting));
      return { open, full, denying, real, everyone, askAll, answers };
    }

    it('is 7 days after asking, whatever the email turns out to be', async () => {
      const { answers } = await fourWhoAsked();
      expect(await answers()).toEqual([7, 7, 7, 7]);
    });

    it('is the same whatever the email until the last moment, and null for all after it', async () => {
      const { everyone, answers } = await fourWhoAsked();
      for (const who of everyone) await age(who, '6 days 23 hours');
      expect(await answers()).toEqual([0, 0, 0, 0]);
      for (const who of everyone) await age(who, '2 hours');
      expect(await answers()).toEqual([null, null, null, null]);
    });

    it('stays the same once old attempts have been removed, by the asker or through the family', async () => {
      const { open, full, denying, everyone, askAll, answers } = await fourWhoAsked();
      for (const who of everyone) await age(who, '8 days');
      for (const family of [open, full, denying]) await ask(newStranger(), family.email);
      expect(await answers()).toEqual([null, null, null, null]);
      await askAll();
      expect(await answers()).toEqual([7, 7, 7, 7]);
    });

    it('is null for someone who never asked', async () => {
      expect(await waiting(newStranger())).toBeNull();
    });

    it('is null once a parent has denied the request, though the denial restarted the request’s clock', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await ask(stranger, parent.email);
      await age(stranger, '6 days');
      await answerNewest(stranger, parent);
      expect(await waiting(stranger)).toBeNull();
      await age(stranger, '2 days');
      expect(await waiting(stranger)).toBeNull();
    });

    it('is given again when they ask after a denial, the same for that family and for an unknown email', async () => {
      const parent = await newFamily();
      const [again, elsewhere] = [newStranger(), newStranger()];
      for (const who of [again, elsewhere]) {
        await ask(who, parent.email);
        await answerNewest(who, parent);
      }
      await ask(again, parent.email);
      await ask(elsewhere, unknownEmail());
      expect([await waiting(again), await waiting(elsewhere)]).toEqual([7, 7]);
      for (const who of [again, elsewhere]) await age(who, '7 days 1 minute');
      expect([await waiting(again), await waiting(elsewhere)]).toEqual([null, null]);
    });

    it('counts from the newest request', async () => {
      const stranger = newStranger();
      await ask(stranger, unknownEmail());
      await age(stranger, '5 days');
      expect(await waiting(stranger)).toBe(2);
      await ask(stranger, unknownEmail());
      expect(await waiting(stranger)).toBe(7);
    });
  });

  describe('filling in an account’s email later', () => {
    const emailOf = async (sub: string) =>
      (await db.selectFrom('accounts').select('email').where('cognito_sub', '=', sub).executeTakeFirstOrThrow()).email;
    /** An account made the way the first ones were, before emails were kept. */
    async function accountWithoutEmail() {
      const family = await newFamily();
      await db.updateTable('accounts').set({ email: null }).where('cognito_sub', '=', family.sub).execute();
      return family;
    }

    it('stores the looked-up email, lower-cased, on an account that has none, so a stranger can then name this parent', async () => {
      const parent = await accountWithoutEmail();
      expect(await emailOf(parent.sub)).toBeNull();
      await backfillAccountEmail(db, parent.sub, async () => `  ${parent.email.toUpperCase()} `);
      expect(await emailOf(parent.sub)).toBe(parent.email);

      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      expect(await requestsFor(parent.familyId)).toHaveLength(1);
    });

    it('does not even look the email up when the account already has one, and never replaces it', async () => {
      const parent = await newFamily();
      let looked = 0;
      await backfillAccountEmail(db, parent.sub, async () => (looked++, 'someone-else@example.test'));
      expect(looked).toBe(0);
      expect(await emailOf(parent.sub)).toBe(parent.email);
    });

    it('leaves the account alone when there is no verified email to store', async () => {
      const parent = await accountWithoutEmail();
      await backfillAccountEmail(db, parent.sub, async () => null);
      expect(await emailOf(parent.sub)).toBeNull();
    });

    it('does nothing for someone with no account', async () => {
      let looked = 0;
      await backfillAccountEmail(db, randomUUID(), async () => (looked++, 'x@example.test'));
      expect(looked).toBe(0);
    });
  });

  describe('making a family', () => {
    it('withdraws a request the user made to join another family', async () => {
      const parent = await newFamily();
      const stranger = newStranger();
      await requestToJoin(db, { cognitoSub: stranger.sub, email: stranger.email, parentEmail: parent.email });
      expect(await requestsFor(parent.familyId)).toHaveLength(1);

      const own = await bootstrapFamily(db, {
        cognitoSub: stranger.sub,
        email: stranger.email,
        familyName: 'Mine',
        parentName: 'S',
        pin: '1234',
      });
      families.push(own.id);
      expect(await requestsFor(parent.familyId)).toEqual([]);
      expect(await accountFamily(stranger.sub)).toBe(own.id);
    });
  });
});
