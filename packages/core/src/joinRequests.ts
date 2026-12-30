import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { withTransaction, type Db } from './db';
import { isUuid } from './ids';
import type { DB } from './schema';

// A signed-in user with no family can ask to join one by naming the email an
// adult in it signs in with (every account is an adult's). A parent approves the
// request (behind the PIN) or denies it; nobody joins a family any other way.
// Requests are short-lived, capped per family, and asking never reveals whether
// a family exists.

/** How many open requests one family can have, so a stranger can't bury its parents in them. */
export const MAX_PENDING_REQUESTS = 5;
/** A request nobody answered stops counting, and stops being shown, after this long. */
export const REQUEST_LIFETIME_DAYS = 7;
export const MAX_REQUESTS_PER_DAY = 5;
export const DENIAL_WAIT_DAYS = 7;

export class TooManyJoinRequestsError extends Error {
  constructor() {
    super(`You can ask to join ${MAX_REQUESTS_PER_DAY} times a day. Try again tomorrow.`);
  }
}

export interface JoinRequest {
  id: string;
  /** The requester's verified email, shown to the parent so they know who is asking. */
  email: string;
  requestedAt: Date;
  expiresAt: Date;
}

/** Emails are compared trimmed and lower-cased, and stored that way. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

// The cut-off is computed by the database, so it agrees with `created_at`'s clock.
const daysAgo = (days: number) => sql<Date>`now() - ${sql.lit(`${days} days`)}::interval`;
const alive = daysAgo(REQUEST_LIFETIME_DAYS);

function expiryOf(createdAt: Date | string): Date {
  const expiry = new Date(createdAt);
  expiry.setUTCDate(expiry.getUTCDate() + REQUEST_LIFETIME_DAYS);
  return expiry;
}

const openRequests = (db: Db, familyId: string) =>
  db
    .selectFrom('join_requests')
    .where('family_id', '=', familyId)
    .where('denied_at', 'is', null)
    .where('created_at', '>', alive);

// The row has to change, so that this person's other transactions conflict with this one.
async function takeTurn(trx: Transaction<DB>, cognitoSub: string) {
  await trx
    .insertInto('join_askers')
    .values({ cognito_sub: cognitoSub, turns: 1 })
    .onConflict((oc) => oc.column('cognito_sub').doUpdateSet((eb) => ({ turns: eb('join_askers.turns', '+', 1) })))
    .execute();
}

async function removeSpentAttempts(trx: Transaction<DB>, column: 'cognito_sub' | 'family_id', value: string) {
  await trx
    .deleteFrom('join_attempts')
    .where(column, '=', value)
    .where(sql<Date>`coalesce(denied_at, created_at)`, '<=', daysAgo(DENIAL_WAIT_DAYS))
    .execute();
}

async function countRequestsToday(trx: Transaction<DB>, cognitoSub: string): Promise<number> {
  const { n } = await trx
    .selectFrom('join_attempts')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('cognito_sub', '=', cognitoSub)
    .where('created_at', '>', daysAgo(1))
    .executeTakeFirstOrThrow();
  return Number(n);
}

async function wasDeniedByFamily(trx: Transaction<DB>, cognitoSub: string, familyId: string): Promise<boolean> {
  const denial = await trx
    .selectFrom('join_attempts')
    .select('id')
    .where('cognito_sub', '=', cognitoSub)
    .where('family_id', '=', familyId)
    .where('denied_at', '>', daysAgo(DENIAL_WAIT_DAYS))
    .executeTakeFirst();
  return denial !== undefined;
}

/**
 * Records that `cognitoSub` wants to join the family of the account whose email
 * is `parentEmail`, replacing any earlier request from the same user.
 *
 * It resolves the same way whether or not anything was recorded: an unknown
 * email, a family that already has {@link MAX_PENDING_REQUESTS} open requests,
 * or one that denied this user in the last {@link DENIAL_WAIT_DAYS} days, is
 * silently ignored. Telling the caller would let anyone probe which emails
 * belong to families.
 *
 * A user over the daily limit is the exception: that throws, changing nothing.
 */
export async function requestToJoin(
  db: Db,
  input: { cognitoSub: string; email: string; parentEmail: string },
): Promise<void> {
  const id = randomUUID();
  const email = normalizeEmail(input.email);
  const parentEmail = normalizeEmail(input.parentEmail);

  await withTransaction(db, async (trx) => {
    await takeTurn(trx, input.cognitoSub);
    await removeSpentAttempts(trx, 'cognito_sub', input.cognitoSub);
    if ((await countRequestsToday(trx, input.cognitoSub)) >= MAX_REQUESTS_PER_DAY) throw new TooManyJoinRequestsError();

    await trx.deleteFrom('join_requests').where('cognito_sub', '=', input.cognitoSub).execute();

    const parent = await trx
      .selectFrom('accounts')
      .select('family_id')
      .where('email', '=', parentEmail)
      // Cognito gives a verified email to one live user, so the newest account is the current one.
      .orderBy('created_at', 'desc')
      .orderBy('cognito_sub') // so that a tie always gives the same answer
      .executeTakeFirst();
    await trx
      .insertInto('join_attempts')
      .values({ id, cognito_sub: input.cognitoSub, family_id: parent?.family_id ?? null })
      .execute();
    if (!parent) return;

    await removeSpentAttempts(trx, 'family_id', parent.family_id);
    if (await wasDeniedByFamily(trx, input.cognitoSub, parent.family_id)) return;

    await trx
      .deleteFrom('join_requests')
      .where('family_id', '=', parent.family_id)
      .where('created_at', '<=', alive)
      .execute();
    const { n } = await trx
      .selectFrom('join_requests')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('family_id', '=', parent.family_id)
      .where('denied_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(n) >= MAX_PENDING_REQUESTS) return;

    await trx
      .insertInto('join_requests')
      .values({ id, cognito_sub: input.cognitoSub, email, family_id: parent.family_id })
      .execute();
  });
}

/** The family's open requests, oldest first. */
export async function listJoinRequests(db: Db, familyId: string): Promise<JoinRequest[]> {
  const rows = await openRequests(db, familyId).select(['id', 'email', 'created_at']).orderBy('created_at').execute();
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    requestedAt: new Date(r.created_at),
    expiresAt: expiryOf(r.created_at),
  }));
}

export async function countJoinRequests(db: Db, familyId: string): Promise<number> {
  const { n } = await openRequests(db, familyId)
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .executeTakeFirstOrThrow();
  return Number(n);
}

/**
 * Lets the requester in: they get an account in this family and the request is
 * gone. False when the request is not this family's, has expired, or is gone.
 * Someone who already has a family (they made their own meanwhile) is not
 * moved; their request is just removed.
 */
export async function approveJoinRequest(db: Db, familyId: string, requestId: string): Promise<boolean> {
  if (!isUuid(requestId)) return false;
  return withTransaction(db, async (trx) => {
    const request = await trx
      .selectFrom('join_requests')
      .selectAll()
      .where('id', '=', requestId)
      .where('family_id', '=', familyId)
      .where('denied_at', 'is', null)
      .where('created_at', '>', alive)
      .executeTakeFirst();
    if (!request) return false;

    await trx.deleteFrom('join_requests').where('id', '=', request.id).execute();
    const existing = await trx
      .selectFrom('accounts')
      .select('family_id')
      .where('cognito_sub', '=', request.cognito_sub)
      .executeTakeFirst();
    if (existing) return false;

    await trx
      .insertInto('accounts')
      .values({ cognito_sub: request.cognito_sub, family_id: familyId, email: request.email })
      .execute();
    return true;
  });
}

/**
 * Turns a request down. It is kept, marked as denied, so the person who asked can be told (see
 * {@link wasJoinRequestDenied}); its 7 days start again from now, so they get the same time to see it.
 * False when it is not this family's, is already answered, or is gone.
 */
export async function denyJoinRequest(db: Db, familyId: string, requestId: string): Promise<boolean> {
  if (!isUuid(requestId)) return false;
  return withTransaction(db, async (trx) => {
    const denied = await trx
      .updateTable('join_requests')
      .set({ denied_at: sql`now()`, created_at: sql`now()` })
      .where('id', '=', requestId)
      .where('family_id', '=', familyId)
      .where('denied_at', 'is', null)
      .where('created_at', '>', alive)
      .returning('cognito_sub')
      .executeTakeFirst();
    if (!denied) return false;

    // An upsert, because a request made before attempts were recorded has no row yet.
    await trx
      .insertInto('join_attempts')
      .values({ id: requestId, cognito_sub: denied.cognito_sub, family_id: familyId, denied_at: sql<Date>`now()` })
      .onConflict((oc) => oc.column('id').doUpdateSet({ denied_at: sql<Date>`now()` }))
      .execute();
    return true;
  });
}

/**
 * Whether a parent turned this user's request down, and they have not asked again since. Only a parent
 * answering makes this true, so it tells the user nothing about an email they only guessed: a request to
 * an unknown email, and one nobody has answered yet, both read as false.
 */
export async function wasJoinRequestDenied(db: Db, cognitoSub: string): Promise<boolean> {
  const row = await db
    .selectFrom('join_requests')
    .select('id')
    .where('cognito_sub', '=', cognitoSub)
    .where('denied_at', 'is not', null)
    .where('created_at', '>', alive)
    .executeTakeFirst();
  return row !== undefined;
}

// Read from `join_attempts`, which has a row whoever was named, so the answer says nothing about the email.
export async function findJoinRequestExpiry(db: Db, cognitoSub: string): Promise<Date | null> {
  const latest = await db
    .selectFrom('join_attempts')
    .select(['created_at', 'denied_at'])
    .where('cognito_sub', '=', cognitoSub)
    .where('created_at', '>', alive)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (!latest || latest.denied_at) return null;
  return expiryOf(latest.created_at);
}
