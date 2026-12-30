import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFamily } from '../src/bootstrap';
import type { Db } from '../src/db';
import { listAccounts, NotInFamilyError, removeAccount, RemoveSelfError } from '../src/families';
import {
  approveJoinRequest,
  denyJoinRequest,
  findJoinRequestExpiry,
  listJoinRequests,
  requestToJoin,
} from '../src/joinRequests';
import { listProfiles } from '../src/profiles';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('accounts of a family (live)', () => {
  let db: Db;
  const families: string[] = [];
  const subs: string[] = [];

  beforeAll(() => {
    db = openLiveDatabase(6);
  });

  afterAll(async () => {
    if (subs.length) {
      await db.deleteFrom('join_askers').where('cognito_sub', 'in', subs).execute();
      await db.deleteFrom('join_attempts').where('cognito_sub', 'in', subs).execute();
      await db.deleteFrom('join_requests').where('cognito_sub', 'in', subs).execute();
    }
    if (families.length) {
      await db.deleteFrom('accounts').where('family_id', 'in', families).execute();
      await db.deleteFrom('profiles').where('family_id', 'in', families).execute();
      await db.deleteFrom('families').where('id', 'in', families).execute();
    }
    await db.destroy();
  }, 60_000);

  function newPerson() {
    const sub = `test-${randomUUID()}`;
    subs.push(sub);
    return { sub, email: `${sub}@example.test` };
  }

  async function newFamily() {
    const parent = newPerson();
    const family = await bootstrapFamily(db, {
      cognitoSub: parent.sub,
      email: parent.email,
      familyName: 'Account test',
      parentName: 'Pat',
      pin: '4821',
    });
    families.push(family.id);
    return { familyId: family.id, parent };
  }

  async function join(family: Awaited<ReturnType<typeof newFamily>>, person = newPerson()) {
    await requestToJoin(db, { cognitoSub: person.sub, email: person.email, parentEmail: family.parent.email });
    const request = (await listJoinRequests(db, family.familyId)).find((r) => r.email === person.email)!;
    await approveJoinRequest(db, family.familyId, request.id);
    return person;
  }

  const emailsOf = async (familyId: string) => (await listAccounts(db, familyId, '')).map((a) => a.email);

  const idOf = async (familyId: string, email: string) =>
    (await listAccounts(db, familyId, '')).find((a) => a.email === email)!.id;

  it('lists the family’s accounts oldest first, marking the caller’s own', async () => {
    const family = await newFamily();
    const other = await join(family);
    await newFamily();

    expect(await listAccounts(db, family.familyId, other.sub)).toEqual([
      { id: expect.any(String), email: family.parent.email, isCaller: false },
      { id: expect.any(String), email: other.email, isCaller: true },
    ]);
  });

  it('orders accounts by when they were made', async () => {
    const family = await newFamily();
    const other = await join(family);

    await db
      .updateTable('accounts')
      .set({ created_at: sql<Date>`now() - interval '1 day'` })
      .where('cognito_sub', '=', other.sub)
      .execute();

    expect(await emailsOf(family.familyId)).toEqual([other.email, family.parent.email]);
  });

  it('names an account by something other than the sign-in id', async () => {
    const family = await newFamily();

    const [account] = await listAccounts(db, family.familyId, family.parent.sub);

    expect(account!.id).not.toContain(family.parent.sub);
  });

  it('removes another account and keeps every reader', async () => {
    const family = await newFamily();
    const other = await join(family);
    const readers = await listProfiles(db, family.familyId);

    const removed = await removeAccount(
      db,
      family.familyId,
      family.parent.sub,
      await idOf(family.familyId, other.email),
    );

    expect(removed).toBe(true);
    expect(await emailsOf(family.familyId)).toEqual([family.parent.email]);
    expect(await listProfiles(db, family.familyId)).toEqual(readers);
  });

  it('refuses to remove the caller’s own account', async () => {
    const family = await newFamily();
    const own = await idOf(family.familyId, family.parent.email);

    await expect(removeAccount(db, family.familyId, family.parent.sub, own)).rejects.toBeInstanceOf(RemoveSelfError);

    expect(await emailsOf(family.familyId)).toEqual([family.parent.email]);
  });

  it('refuses a caller who is no longer in the family', async () => {
    const family = await newFamily();
    const parentId = await idOf(family.familyId, family.parent.email);

    await expect(removeAccount(db, family.familyId, newPerson().sub, parentId)).rejects.toBeInstanceOf(
      NotInFamilyError,
    );

    expect(await emailsOf(family.familyId)).toEqual([family.parent.email]);
  });

  it('answers another family’s account like one that does not exist', async () => {
    const mine = await newFamily();
    const theirs = await newFamily();
    const theirId = await idOf(theirs.familyId, theirs.parent.email);

    for (const id of [theirId, randomUUID(), '']) {
      expect(await removeAccount(db, mine.familyId, mine.parent.sub, id)).toBe(false);
    }

    expect(await emailsOf(theirs.familyId)).toEqual([theirs.parent.email]);
  });

  it('leaves the removed person with no request shown as waiting', async () => {
    const family = await newFamily();
    const other = await join(family);

    await removeAccount(db, family.familyId, family.parent.sub, await idOf(family.familyId, other.email));

    expect(await findJoinRequestExpiry(db, other.sub)).toBeNull();
  });

  it('keeps another family’s denial of the removed person', async () => {
    const [first, second] = [await newFamily(), await newFamily()];
    const person = newPerson();
    await requestToJoin(db, { cognitoSub: person.sub, email: person.email, parentEmail: first.parent.email });
    const [request] = await listJoinRequests(db, first.familyId);
    await denyJoinRequest(db, first.familyId, request!.id);
    await join(second, person);

    await removeAccount(db, second.familyId, second.parent.sub, await idOf(second.familyId, person.email));
    await requestToJoin(db, { cognitoSub: person.sub, email: person.email, parentEmail: first.parent.email });

    expect(await listJoinRequests(db, first.familyId)).toEqual([]);
  });

  it('lets a removed person ask again and be let back in', async () => {
    const family = await newFamily();
    const other = await join(family);
    await removeAccount(db, family.familyId, family.parent.sub, await idOf(family.familyId, other.email));

    await join(family, other);

    expect(await emailsOf(family.familyId)).toEqual([family.parent.email, other.email]);
  });

  // Whether the two overlap is down to timing, so many families race at once. Without the write to
  // the family row, both of a pair commit (write skew) and the family is left with no account.
  it('leaves one adult when two remove each other at the same moment', async () => {
    const pairs = [];
    for (let i = 0; i < 10; i++) {
      const family = await newFamily();
      const other = await join(family);
      const ids = [await idOf(family.familyId, family.parent.email), await idOf(family.familyId, other.email)] as const;
      pairs.push({ family, other, ids });
    }

    const races = await Promise.all(
      pairs.map(async ({ family, other, ids: [parentId, otherId] }) => ({
        familyId: family.familyId,
        results: await Promise.allSettled([
          removeAccount(db, family.familyId, family.parent.sub, otherId),
          removeAccount(db, family.familyId, other.sub, parentId),
        ]),
      })),
    );

    for (const { familyId, results } of races) {
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(
        NotInFamilyError,
      );
      expect(await emailsOf(familyId)).toHaveLength(1);
    }
  }, 120_000);
});
