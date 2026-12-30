import { graphql, type GraphQLObjectType } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@gnl-books/core';

const {
  getFamily,
  getFamilyTimezone,
  getFamilyToday,
  setFamilyTimezone,
  bootstrapFamily,
  attemptParentUnlock,
  cacheHardcoverBook,
  listProfiles,
  getProfile,
  createProfile,
  updateProfileLook,
  renameProfile,
  editProfile,
  addToShelf,
  listCurrentReads,
  listEntriesOfBook,
  listProgressDays,
  listShelves,
  rateEntry,
  reviewEntry,
  finishEntry,
  setDateRead,
  setReadingDates,
  logProgress,
  getGoals,
  setGoal,
  addManualBook,
  editManualBook,
  removeEntry,
  exportGoodreadsCsv,
  getBook,
  removeGoal,
  deleteProfile,
  requestToJoin,
  listJoinRequests,
  countJoinRequests,
  approveJoinRequest,
  denyJoinRequest,
  wasJoinRequestDenied,
  findJoinRequestExpiry,
  readAgain,
  stopReadingAgain,
  addRead,
  updateRead,
  removeRead,
  undoMove,
  undoRemoval,
  listAccounts,
  removeAccount,
} = vi.hoisted(() => ({
  listEntriesOfBook: vi.fn(),
  undoMove: vi.fn(),
  undoRemoval: vi.fn(),
  listProgressDays: vi.fn(),
  readAgain: vi.fn(),
  stopReadingAgain: vi.fn(),
  addRead: vi.fn(),
  updateRead: vi.fn(),
  removeRead: vi.fn(),
  listAccounts: vi.fn(),
  removeAccount: vi.fn(),
  setReadingDates: vi.fn(),
  updateProfileLook: vi.fn(),
  renameProfile: vi.fn(),
  editProfile: vi.fn(),
  getFamily: vi.fn(),
  getFamilyTimezone: vi.fn(),
  getFamilyToday: vi.fn(),
  setFamilyTimezone: vi.fn(),
  bootstrapFamily: vi.fn(),
  attemptParentUnlock: vi.fn(),
  cacheHardcoverBook: vi.fn(),
  listProfiles: vi.fn(),
  getProfile: vi.fn(),
  createProfile: vi.fn(),
  addToShelf: vi.fn(),
  listCurrentReads: vi.fn(),
  listShelves: vi.fn(),
  rateEntry: vi.fn(),
  reviewEntry: vi.fn(),
  finishEntry: vi.fn(),
  setDateRead: vi.fn(),
  logProgress: vi.fn(),
  getGoals: vi.fn(),
  setGoal: vi.fn(),
  addManualBook: vi.fn(),
  editManualBook: vi.fn(),
  removeEntry: vi.fn(),
  exportGoodreadsCsv: vi.fn(),
  getBook: vi.fn(),
  removeGoal: vi.fn(),
  deleteProfile: vi.fn(),
  requestToJoin: vi.fn(),
  listJoinRequests: vi.fn(),
  countJoinRequests: vi.fn(),
  approveJoinRequest: vi.fn(),
  denyJoinRequest: vi.fn(),
  wasJoinRequestDenied: vi.fn(),
  findJoinRequestExpiry: vi.fn(),
}));
// Only what touches the database is mocked; the PIN rule and the error classes
// are the real ones, so these tests cannot drift from core.
vi.mock('@gnl-books/core', async () => {
  const actual = await vi.importActual<typeof import('@gnl-books/core')>('@gnl-books/core');
  return {
    ...actual,
    getFamily,
    getFamilyTimezone,
    getFamilyToday,
    setFamilyTimezone,
    bootstrapFamily,
    attemptParentUnlock,
    cacheHardcoverBook,
    listProfiles,
    getProfile,
    createProfile,
    updateProfileLook,
    renameProfile,
    editProfile,
    addToShelf,
    listCurrentReads,
    listEntriesOfBook,
    listProgressDays,
    listShelves,
    rateEntry,
    reviewEntry,
    finishEntry,
    setDateRead,
    setReadingDates,
    logProgress,
    getGoals,
    setGoal,
    addManualBook,
    editManualBook,
    removeEntry,
    exportGoodreadsCsv,
    getBook,
    removeGoal,
    deleteProfile,
    requestToJoin,
    listJoinRequests,
    countJoinRequests,
    approveJoinRequest,
    denyJoinRequest,
    wasJoinRequestDenied,
    findJoinRequestExpiry,
    readAgain,
    stopReadingAgain,
    addRead,
    updateRead,
    removeRead,
    undoMove,
    undoRemoval,
    listAccounts,
    removeAccount,
  };
});
import {
  AlreadyBootstrappedError,
  BookSourceError,
  DateInFutureError,
  ExportTooLargeError,
  InvalidTimezoneError,
  NotFinishedError,
  NotOnReadShelfError,
  NotReadingAgainError,
  NotStartedError,
  ProgressRejectedError,
  StartAfterFinishError,
  TooManyReadsError,
  ReadConflictError,
  UndoRejectedError,
  UndoRemovalRejectedError,
  LastProfileError,
  TooManyFamiliesError,
  TooManyJoinRequestsError,
  TooManyProfilesError,
  NotInFamilyError,
  RemoveSelfError,
} from '@gnl-books/core';

import type { Context } from '../src/context';
import { createParentTokens, MAX_LIFETIME_SECONDS } from '../src/parentToken';
import { schema } from '../src/schema';

const db = {} as Db;
const expiresAt = new Date('2026-11-08T12:02:00Z');
const parentTokens = { issue: vi.fn(), verify: vi.fn() };
const books = { name: 'hardcover' as const, search: vi.fn(), getById: vi.fn() };
const run = (source: string, context: Partial<Context> = {}) =>
  graphql({
    schema,
    source,
    contextValue: {
      db,
      cognitoSub: 'sub-123',
      verifiedEmail: async () => 'caller@example.test',
      familyId: null,
      isParent: false,
      parentUnlockStartedAt: null,
      parentTokens,
      books,
      ...context,
    },
  });

beforeEach(() => {
  getFamily.mockReset();
  getFamilyTimezone.mockReset();
  getFamilyToday.mockReset();
  setFamilyTimezone.mockReset();
  bootstrapFamily.mockReset();
  attemptParentUnlock.mockReset();
  cacheHardcoverBook.mockReset();
  listProfiles.mockReset();
  getProfile.mockReset();
  createProfile.mockReset();
  updateProfileLook.mockReset();
  renameProfile.mockReset();
  editProfile.mockReset();
  addToShelf.mockReset();
  listCurrentReads.mockReset();
  listProgressDays.mockReset();
  listShelves.mockReset();
  listEntriesOfBook.mockReset();
  rateEntry.mockReset();
  reviewEntry.mockReset();
  finishEntry.mockReset();
  setDateRead.mockReset();
  setReadingDates.mockReset();
  logProgress.mockReset();
  getGoals.mockReset();
  setGoal.mockReset();
  addManualBook.mockReset();
  editManualBook.mockReset();
  removeEntry.mockReset();
  exportGoodreadsCsv.mockReset();
  getBook.mockReset();
  removeGoal.mockReset();
  deleteProfile.mockReset();
  requestToJoin.mockReset();
  listJoinRequests.mockReset();
  countJoinRequests.mockReset();
  approveJoinRequest.mockReset();
  denyJoinRequest.mockReset();
  wasJoinRequestDenied.mockReset();
  findJoinRequestExpiry.mockReset();
  readAgain.mockReset();
  stopReadingAgain.mockReset();
  addRead.mockReset();
  updateRead.mockReset();
  removeRead.mockReset();
  undoMove.mockReset();
  undoRemoval.mockReset();
  listAccounts.mockReset();
  removeAccount.mockReset();
  books.search.mockReset();
  books.getById.mockReset();
  parentTokens.issue.mockReset().mockResolvedValue({ token: 'new-token', expiresAt });
});

describe('readingProgress', () => {
  const ask = '{ readingProgress(shelfEntryId: "e-1") { day page percent } }';

  it('is refused before the caller has a family, without reading anything', async () => {
    const result = await run(ask);

    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(listProgressDays).not.toHaveBeenCalled();
  });

  it('lists the days of one entry, within the caller’s family', async () => {
    const days = [
      { day: '2026-03-05', page: 20, percent: null },
      { day: '2026-03-04', page: null, percent: 5 },
    ];
    listProgressDays.mockResolvedValue(days);

    const result = await run(ask, { familyId: 'family-1' });

    expect(result.data).toEqual({ readingProgress: days });
    expect(listProgressDays).toHaveBeenCalledExactlyOnceWith(db, 'family-1', 'e-1');
  });
});

describe('me', () => {
  it('reports no family before bootstrap', async () => {
    const result = await run('{ me { familyId } }');
    expect(result).toEqual({ data: { me: { familyId: null } } });
  });

  it('reports the caller’s family', async () => {
    const result = await run('{ me { familyId } }', { familyId: 'family-1' });
    expect(result).toEqual({ data: { me: { familyId: 'family-1' } } });
  });
});

describe('joinRequestDenied', () => {
  const ask = '{ joinRequestDenied }';

  it('is true for someone with no family whose request a parent denied, looked up by their own sub', async () => {
    wasJoinRequestDenied.mockResolvedValue(true);
    expect((await run(ask, { cognitoSub: 'sub-from-token' })).data).toEqual({ joinRequestDenied: true });
    expect(wasJoinRequestDenied).toHaveBeenCalledWith(db, 'sub-from-token');
  });

  it('is false for someone with no family and nothing denied', async () => {
    wasJoinRequestDenied.mockResolvedValue(false);
    expect((await run(ask)).data).toEqual({ joinRequestDenied: false });
  });

  // A member has nothing to be told, and the lookup would be a wasted read.
  it('is false for a family member, without looking anything up', async () => {
    wasJoinRequestDenied.mockResolvedValue(true);
    expect((await run(ask, { familyId: 'family-1' })).data).toEqual({ joinRequestDenied: false });
    expect(wasJoinRequestDenied).not.toHaveBeenCalled();
  });

  it('is not looked up by the ordinary family query', async () => {
    await run('{ me { familyId } }');
    expect(wasJoinRequestDenied).not.toHaveBeenCalled();
  });
});

describe('joinRequestExpiresAt', () => {
  const ask = '{ joinRequestExpiresAt }';

  it('is when the caller’s request runs out, looked up by their own sub', async () => {
    findJoinRequestExpiry.mockResolvedValue(new Date('2026-11-18T12:00:00Z'));
    expect((await run(ask, { cognitoSub: 'sub-from-token' })).data).toEqual({
      joinRequestExpiresAt: '2026-11-18T12:00:00.000Z',
    });
    expect(findJoinRequestExpiry).toHaveBeenCalledWith(db, 'sub-from-token');
  });

  it('is null when there is no request to wait for', async () => {
    findJoinRequestExpiry.mockResolvedValue(null);
    expect(await run(ask)).toEqual({ data: { joinRequestExpiresAt: null } });
  });

  it('is null for a family member, without looking anything up', async () => {
    findJoinRequestExpiry.mockResolvedValue(new Date());
    expect(await run(ask, { familyId: 'family-1' })).toEqual({ data: { joinRequestExpiresAt: null } });
    expect(findJoinRequestExpiry).not.toHaveBeenCalled();
  });

  it('takes no argument, so nobody can ask about someone else', async () => {
    const result = await run('{ joinRequestExpiresAt(cognitoSub: "someone-else") }');
    expect(result.errors).toHaveLength(1);
    expect(findJoinRequestExpiry).not.toHaveBeenCalled();
  });
});

describe('family', () => {
  it('is refused before the caller has a family, and never touches the database', async () => {
    const result = await run('{ family { name } }');
    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.message).toMatch(/not authorized/i);
    // A refusal is FORBIDDEN, not INTERNAL_SERVER_ERROR, so a client can tell them apart.
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(getFamily).not.toHaveBeenCalled();
  });

  it('reads the family named by the context, not by anything the client sends', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    const result = await run('{ family { id name } }', { familyId: 'family-1' });
    expect(getFamily).toHaveBeenCalledWith(db, 'family-1');
    expect(result).toEqual({ data: { family: { id: 'family-1', name: 'Giannell' } } });
  });

  it('is NOT_FOUND when the family is missing', async () => {
    getFamily.mockResolvedValue(undefined);
    expect(codeOf(await run('{ family { name } }', { familyId: 'family-1' }))).toBe('NOT_FOUND');
  });

  it('takes no arguments, so an id cannot be passed', async () => {
    const result = await run('{ family(id: "someone-elses") { name } }', { familyId: 'family-1' });
    expect(result.errors?.[0]?.message).toMatch(/unknown argument/i);
    expect(getFamily).not.toHaveBeenCalled();
  });

  it('never exposes the PIN hash', async () => {
    const result = await run('{ family { parentPinHash } }', { familyId: 'family-1' });
    expect(result.errors?.[0]?.message).toMatch(/cannot query field/i);
  });
});

describe('family.currentReads', () => {
  const inFamily = { familyId: 'fam-1' };

  it('is refused before the caller has a family, and never touches the database', async () => {
    const result = await run('{ family { currentReads { profileId } } }');

    expect(result.errors?.[0]?.extensions.code).toBe('FORBIDDEN');
    expect(listCurrentReads).not.toHaveBeenCalled();
  });

  it('lists the books of the family named by the context', async () => {
    getFamily.mockResolvedValue({ id: 'fam-1', name: 'The Gnls' });
    listCurrentReads.mockResolvedValue([
      { profileId: 'p-1', book: { id: 'b-1', title: 'Holes', authors: ['Louis Sachar'] } },
    ]);

    const result = await run('{ family { currentReads { profileId book { id title authors } } } }', inFamily);

    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      family: { currentReads: [{ profileId: 'p-1', book: { id: 'b-1', title: 'Holes', authors: ['Louis Sachar'] } }] },
    });
    expect(listCurrentReads).toHaveBeenCalledExactlyOnceWith(db, 'fam-1');
  });

  it('offers nothing but who is reading and which book', () => {
    const type = schema.getType('CurrentRead') as GraphQLObjectType;

    expect(Object.keys(type.getFields()).sort()).toEqual(['book', 'profileId']);
  });
});

describe('createFamily', () => {
  const mutation = (args = 'familyName: "Giannell", parentName: "Anthony", pin: "4821"') =>
    `mutation { createFamily(${args}) { id name } }`;

  it('creates the family for the signed-in user, from the verified identity', async () => {
    bootstrapFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    const result = await run(mutation(), { cognitoSub: 'sub-from-token' });
    expect(result).toEqual({ data: { createFamily: { id: 'family-1', name: 'Giannell' } } });
    expect(bootstrapFamily).toHaveBeenCalledWith(db, {
      cognitoSub: 'sub-from-token',
      // The verified email, so a later user can name this parent to ask to join.
      email: 'caller@example.test',
      familyName: 'Giannell',
      parentName: 'Anthony',
      pin: '4821',
    });
  });

  it('trims the names', async () => {
    bootstrapFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    await run(mutation('familyName: "  Giannell ", parentName: " Anthony  ", pin: "4821"'));
    expect(bootstrapFamily).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ familyName: 'Giannell', parentName: 'Anthony' }),
    );
  });

  it('is refused, FORBIDDEN, for someone who already has a family', async () => {
    const result = await run(mutation(), { familyId: 'family-1' });
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(bootstrapFamily).not.toHaveBeenCalled();
  });

  it.each([
    ['a short PIN', 'familyName: "G", parentName: "A", pin: "123"'],
    ['a long PIN', 'familyName: "G", parentName: "A", pin: "123456789"'],
    ['a PIN with letters', 'familyName: "G", parentName: "A", pin: "12ab"'],
    ['an empty family name', 'familyName: "  ", parentName: "A", pin: "4821"'],
    ['an empty parent name', 'familyName: "G", parentName: "", pin: "4821"'],
    ['an over-long name', `familyName: "${'x'.repeat(61)}", parentName: "A", pin: "4821"`],
  ])('rejects %s with BAD_USER_INPUT before touching the database', async (_name, args) => {
    const result = await run(mutation(args));
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(bootstrapFamily).not.toHaveBeenCalled();
  });

  it('reports a lost race as CONFLICT', async () => {
    bootstrapFamily.mockRejectedValue(new AlreadyBootstrappedError());
    const result = await run(mutation());
    expect(result.errors?.[0]?.extensions?.code).toBe('CONFLICT');
  });

  it('still makes the family when Cognito has no verified email, just without one on the account', async () => {
    bootstrapFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    await run(mutation(), { verifiedEmail: async () => null });
    expect(bootstrapFamily).toHaveBeenCalledWith(db, expect.objectContaining({ email: null }));
  });

  it('reports a full app as LIMIT_REACHED', async () => {
    bootstrapFamily.mockRejectedValue(new TooManyFamiliesError());
    const result = await run(mutation());
    expect(result.errors?.[0]?.extensions?.code).toBe('LIMIT_REACHED');
    expect(result.errors?.[0]?.message).toBe('The app is not taking new families right now');
  });

  it('does not dress an unexpected failure up as a user error', async () => {
    bootstrapFamily.mockRejectedValue(new Error('connection reset'));
    const result = await run(mutation());
    // (Apollo adds INTERNAL_SERVER_ERROR and masks the message; see access.test.ts.)
    expect(result.errors).toHaveLength(1);
    expect(['CONFLICT', 'BAD_USER_INPUT', 'FORBIDDEN']).not.toContain(result.errors?.[0]?.extensions?.code);
  });

  it('requires all three arguments', async () => {
    const result = await run('mutation { createFamily(familyName: "G") { id } }');
    expect(result.errors?.[0]?.message).toMatch(/required/i);
    expect(bootstrapFamily).not.toHaveBeenCalled();
  });
});

describe('unlockParent', () => {
  const unlock = (pin = '4821') => `mutation { unlockParent(pin: "${pin}") { token expiresAt } }`;
  const member = { familyId: 'family-1' };

  it('returns a token for the right PIN, issued for the verified user and family', async () => {
    attemptParentUnlock.mockResolvedValue({ ok: true });
    const result = await run(unlock(), { ...member, cognitoSub: 'sub-from-token' });
    expect(result).toEqual({
      data: { unlockParent: { token: 'new-token', expiresAt: '2026-11-08T12:02:00.000Z' } },
    });
    expect(attemptParentUnlock).toHaveBeenCalledWith(db, 'family-1', '4821');
    // A fresh unlock has no `startedAt`: the cap counts from now.
    expect(parentTokens.issue).toHaveBeenCalledWith({ sub: 'sub-from-token', familyId: 'family-1' });
  });

  it('says how many tries are left after a wrong PIN, and issues nothing', async () => {
    attemptParentUnlock.mockResolvedValue({ ok: false, reason: 'wrong', attemptsRemaining: 3 });
    const result = await run(unlock('0000'), member);
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: 'PIN_INCORRECT', attemptsRemaining: 3 });
    expect(result.data).toBeNull();
    expect(parentTokens.issue).not.toHaveBeenCalled();
  });

  it('says when to try again once locked, and issues nothing', async () => {
    const until = new Date('2026-11-08T12:15:00Z');
    attemptParentUnlock.mockResolvedValue({ ok: false, reason: 'locked', until });
    const result = await run(unlock(), member);
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: 'PIN_LOCKED', retryAt: '2026-11-08T12:15:00.000Z' });
    expect(parentTokens.issue).not.toHaveBeenCalled();
  });

  it.each(['123', '123456789', 'abcd', ''])(
    'rejects the malformed PIN %j without counting it as a guess',
    async (pin) => {
      const result = await run(unlock(pin), member);
      expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(attemptParentUnlock).not.toHaveBeenCalled();
    },
  );

  it('is FORBIDDEN before there is a family to unlock', async () => {
    const result = await run(unlock());
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(attemptParentUnlock).not.toHaveBeenCalled();
  });
});

describe('renewParentUnlock', () => {
  const renew = 'mutation { renewParentUnlock { token expiresAt } }';

  it('is FORBIDDEN for someone who has not unlocked, and issues nothing', async () => {
    const result = await run(renew, { familyId: 'family-1', isParent: false });
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(parentTokens.issue).not.toHaveBeenCalled();
  });

  it('renews for an unlocked parent, keeping the original start so the cap still applies', async () => {
    const startedAt = new Date('2026-11-08T11:58:00Z');
    const result = await run(renew, {
      familyId: 'family-1',
      isParent: true,
      parentUnlockStartedAt: startedAt,
      cognitoSub: 'sub-123',
    });
    expect(result.data).toEqual({ renewParentUnlock: { token: 'new-token', expiresAt: '2026-11-08T12:02:00.000Z' } });
    expect(parentTokens.issue).toHaveBeenCalledWith({ sub: 'sub-123', familyId: 'family-1', startedAt });
  });

  it('is UNLOCK_EXPIRED when the cap is reached during the renewal', async () => {
    const result = await run(renew, {
      familyId: 'family-1',
      isParent: true,
      parentUnlockStartedAt: new Date(Date.now() - MAX_LIFETIME_SECONDS * 1000),
      parentTokens: createParentTokens('a'.repeat(48)),
    });
    expect(codeOf(result)).toBe('UNLOCK_EXPIRED');
    expect(result.errors?.[0]?.message).toBe('Parent unlock expired. Enter the PIN again.');
  });
});

describe('profiles', () => {
  const sam = { id: 'p-1', name: 'Sam', emoji: '🦊', color: '#3366cc', isParent: false };

  it("lists the caller's family's profiles, using the family from the context", async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Test' });
    listProfiles.mockResolvedValue([sam]);
    const result = await run('{ family { profiles { id name emoji color isParent } } }', { familyId: 'family-1' });
    expect(result.data).toEqual({ family: { profiles: [sam] } });
    expect(listProfiles).toHaveBeenCalledWith(db, 'family-1');
  });

  it('does not list profiles for a caller with no family, even through createFamily', async () => {
    bootstrapFamily.mockResolvedValue({ id: 'new-family', name: 'New' });
    const result = await run(
      'mutation { createFamily(familyName: "New", parentName: "Pat", pin: "4821") { id profiles { id } } }',
    );
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(listProfiles).not.toHaveBeenCalled();
  });

  it('looks a profile up within the caller’s family only', async () => {
    getProfile.mockResolvedValue(sam);
    const result = await run('{ profile(id: "p-1") { name } }', { familyId: 'family-1' });
    expect(result.data).toEqual({ profile: { name: 'Sam' } });
    expect(getProfile).toHaveBeenCalledWith(db, 'family-1', 'p-1');
  });

  it('is null, not an error, for a profile that is not theirs', async () => {
    getProfile.mockResolvedValue(undefined);
    const result = await run('{ profile(id: "someone-elses") { name } }', { familyId: 'family-1' });
    expect(result).toEqual({ data: { profile: null } });
  });

  it('is FORBIDDEN to look up a profile before there is a family, without touching the database', async () => {
    const result = await run('{ profile(id: "p-1") { name } }');
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(getProfile).not.toHaveBeenCalled();
  });
});

describe('createProfile', () => {
  const create = (input: string) => `mutation { createProfile(input: ${input}) { id name emoji color isParent } }`;
  const parent = { familyId: 'family-1', isParent: true };
  const made = { id: 'p-2', name: 'Alex', emoji: null, color: null, isParent: false };

  it('creates a profile in the caller’s family, trimmed, as a non-parent by default', async () => {
    createProfile.mockResolvedValue(made);
    const result = await run(create('{ name: "  Alex  ", emoji: "🦊", color: "#3366CC" }'), parent);
    expect(result.errors).toBeUndefined();
    expect(createProfile).toHaveBeenCalledWith(db, 'family-1', {
      name: 'Alex',
      emoji: '🦊',
      color: '#3366CC',
      isParent: false,
    });
  });

  it('can make a second adult a parent profile', async () => {
    createProfile.mockResolvedValue({ ...made, isParent: true });
    await run(create('{ name: "Jo", isParent: true }'), parent);
    expect(createProfile).toHaveBeenCalledWith(db, 'family-1', expect.objectContaining({ isParent: true }));
  });

  it('treats a blank emoji or color as not given', async () => {
    createProfile.mockResolvedValue(made);
    await run(create('{ name: "Alex", emoji: "  ", color: "" }'), parent);
    expect(createProfile).toHaveBeenCalledWith(db, 'family-1', {
      name: 'Alex',
      emoji: undefined,
      color: undefined,
      isParent: false,
    });
  });

  it.each([
    ['an empty name', '{ name: "   " }'],
    ['an over-long name', `{ name: "${'x'.repeat(61)}" }`],
    ['a long emoji', '{ name: "A", emoji: "123456789" }'],
    ['a color without the #', '{ name: "A", color: "3366cc" }'],
    ['a short color', '{ name: "A", color: "#fff" }'],
    ['a color that is not hex', '{ name: "A", color: "#3366zz" }'],
  ])('rejects %s as bad input, writing nothing', async (_name, input) => {
    const result = await run(create(input), parent);
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(createProfile).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN unless a parent has unlocked, even for a signed-in family member', async () => {
    const result = await run(create('{ name: "Alex" }'), { familyId: 'family-1', isParent: false });
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(createProfile).not.toHaveBeenCalled();
  });

  it('reports the profile limit as LIMIT_REACHED', async () => {
    createProfile.mockRejectedValue(new TooManyProfilesError());
    const result = await run(create('{ name: "Alex" }'), parent);
    expect(result.errors?.[0]?.extensions?.code).toBe('LIMIT_REACHED');
  });
});

describe('updateProfileLook', () => {
  const change = (args: string) => `mutation { updateProfileLook(profileId: "p-1"${args}) { id emoji color } }`;
  const kid = { familyId: 'family-1', isParent: false };
  const changed = { id: 'p-1', name: 'Sam', emoji: '🦊', color: '#3366cc', isParent: false };

  it('lets a family member set the look without a parent unlock', async () => {
    updateProfileLook.mockResolvedValue(changed);
    const result = await run(change(', emoji: " 🦊 ", color: "#3366cc"'), kid);
    expect(result.data).toEqual({ updateProfileLook: { id: 'p-1', emoji: '🦊', color: '#3366cc' } });
    expect(updateProfileLook).toHaveBeenCalledWith(db, 'family-1', 'p-1', { emoji: '🦊', color: '#3366cc' });
  });

  it.each([
    ['left out', ''],
    ['null', ', emoji: null, color: null'],
    ['blank', ', emoji: "  ", color: ""'],
  ])('removes an emoji and color that are %s', async (_name, args) => {
    updateProfileLook.mockResolvedValue(changed);
    await run(change(args), kid);
    expect(updateProfileLook).toHaveBeenCalledWith(db, 'family-1', 'p-1', { emoji: null, color: null });
  });

  it.each([
    ['a long emoji', ', emoji: "123456789"'],
    ['a color that is not hex', ', color: "#3366zz"'],
  ])('rejects %s as bad input, writing nothing', async (_name, args) => {
    const result = await run(change(args), kid);
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(updateProfileLook).not.toHaveBeenCalled();
  });

  it.each(['name: "Mallory"', 'isParent: true'])('has no way to pass %s', async (arg) => {
    const result = await run(change(`, ${arg}`), { familyId: 'family-1', isParent: true });
    expect(result.errors?.[0]?.message).toContain('Unknown argument');
    expect(updateProfileLook).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for a reader outside the family', async () => {
    updateProfileLook.mockResolvedValue(undefined);
    expect((await run(change(''), kid)).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('is FORBIDDEN before there is a family', async () => {
    expect((await run(change(''))).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(updateProfileLook).not.toHaveBeenCalled();
  });
});

describe('renameProfile', () => {
  const rename = (name: string) => `mutation { renameProfile(profileId: "p-1", name: "${name}") { id name } }`;
  const parent = { familyId: 'family-1', isParent: true };

  it('renames a reader of the caller’s family, trimmed', async () => {
    renameProfile.mockResolvedValue({ id: 'p-1', name: 'Sam', emoji: null, color: null, isParent: false });
    const result = await run(rename('  Sam  '), parent);
    expect(result.data).toEqual({ renameProfile: { id: 'p-1', name: 'Sam' } });
    expect(renameProfile).toHaveBeenCalledWith(db, 'family-1', 'p-1', 'Sam');
  });

  it.each([
    ['an empty name', '   '],
    ['an over-long name', 'x'.repeat(61)],
  ])('rejects %s as bad input, writing nothing', async (_name, name) => {
    const result = await run(rename(name), parent);
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(renameProfile).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN unless a parent has unlocked', async () => {
    const result = await run(rename('Sam'), { familyId: 'family-1', isParent: false });
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(renameProfile).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for a reader outside the family', async () => {
    renameProfile.mockResolvedValue(undefined);
    expect((await run(rename('Sam'), parent)).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });
});

describe('editProfile', () => {
  const edit = (name: string, isParent = true) =>
    `mutation { editProfile(profileId: "p-1", name: "${name}", isParent: ${isParent}) { id name isParent } }`;
  const parent = { familyId: 'family-1', isParent: true };

  it.each([true, false])(
    'saves the trimmed name and a parent label of %s for the caller’s family',
    async (isParent) => {
      editProfile.mockResolvedValue({ id: 'p-1', name: 'Sam', emoji: null, color: null, isParent });
      const result = await run(edit('  Sam  ', isParent), parent);
      expect(result.data).toEqual({ editProfile: { id: 'p-1', name: 'Sam', isParent } });
      expect(editProfile).toHaveBeenCalledWith(db, 'family-1', 'p-1', { name: 'Sam', isParent });
    },
  );

  it.each([
    ['a blank name', '   '],
    ['an over-long name', 'x'.repeat(61)],
  ])('rejects %s as bad input, writing nothing', async (_name, name) => {
    const result = await run(edit(name), parent);
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(editProfile).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN unless a parent has unlocked', async () => {
    const result = await run(edit('Sam'), { familyId: 'family-1', isParent: false });
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(editProfile).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for a reader outside the family', async () => {
    editProfile.mockResolvedValue(undefined);
    expect((await run(edit('Sam'), parent)).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });
});

describe('searchBooks', () => {
  const search = (query: string) =>
    `{ searchBooks(query: ${JSON.stringify(query)}) { id sourceId title authors pages seriesPosition coverUrl } }`;
  const hit = { sourceId: '101', title: 'Dog Man', authors: ['Dav Pilkey'], pages: 240, seriesPosition: 1 };

  it('returns the catalog hits with no library id, and writes nothing', async () => {
    books.search.mockResolvedValue([hit]);
    const result = await run(search('dog man'), { familyId: 'family-1' });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      searchBooks: [
        {
          id: null,
          sourceId: '101',
          title: 'Dog Man',
          authors: ['Dav Pilkey'],
          pages: 240,
          seriesPosition: 1,
          coverUrl: null,
        },
      ],
    });
    expect(cacheHardcoverBook).not.toHaveBeenCalled();
  });

  it('trims the query before searching', async () => {
    books.search.mockResolvedValue([]);
    await run(search('  dog man  '), { familyId: 'family-1' });
    expect(books.search).toHaveBeenCalledWith('dog man');
  });

  it.each([
    ['an empty query', ''],
    ['a blank query', '   '],
    ['an over-long query', 'x'.repeat(201)],
  ])('rejects %s as bad input without calling the catalog', async (_name, query) => {
    const result = await run(search(query), { familyId: 'family-1' });
    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(books.search).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family, and never calls the catalog', async () => {
    const result = await run(search('dog man'));
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(books.search).not.toHaveBeenCalled();
  });

  it.each([
    ['unauthorized', 'BOOK_SOURCE_UNAUTHORIZED', 'Hardcover token needs to be renewed'],
    ['rate_limited', 'BOOK_SOURCE_RATE_LIMITED', 'busy'],
    ['timeout', 'BOOK_SOURCE_TIMEOUT', 'too long'],
    ['unavailable', 'BOOK_SOURCE_UNAVAILABLE', 'unavailable'],
  ] as const)(
    'reports a %s catalog failure as %s, without the catalog’s own message',
    async (code, graphqlCode, text) => {
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      books.search.mockRejectedValue(
        new BookSourceError(code, 'api.hardcover.app said token abc123 is bad', { retryAfterSeconds: 7 }),
      );
      const result = await run(search('dog man'), { familyId: 'family-1' });
      const [error] = result.errors ?? [];
      expect(error?.extensions?.code).toBe(graphqlCode);
      expect(error?.message).toContain(text);
      expect(error?.message).not.toContain('abc123');
      expect(error?.extensions?.retryAfterSeconds).toBe(7);
    },
  );
});

describe('importBook', () => {
  const imp = 'mutation { importBook(sourceId: " 101 ") { id sourceId title publisher } }';
  const detail = { sourceId: '101', title: 'Dog Man', authors: ['Dav Pilkey'], publisher: 'Graphix' };

  it('caches the full record and returns our id with it', async () => {
    books.getById.mockResolvedValue(detail);
    cacheHardcoverBook.mockResolvedValue('book-uuid');
    const result = await run(imp, { familyId: 'family-1' });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      importBook: { id: 'book-uuid', sourceId: '101', title: 'Dog Man', publisher: 'Graphix' },
    });
    expect(books.getById).toHaveBeenCalledWith('101');
    expect(cacheHardcoverBook).toHaveBeenCalledWith(db, detail);
  });

  it('is NOT_FOUND when the catalog has no such book, and caches nothing', async () => {
    books.getById.mockResolvedValue(null);
    const result = await run(imp, { familyId: 'family-1' });
    expect(result.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
    expect(cacheHardcoverBook).not.toHaveBeenCalled();
  });

  it('caches nothing when the catalog fails', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    books.getById.mockRejectedValue(new BookSourceError('unavailable', 'down'));
    const result = await run(imp, { familyId: 'family-1' });
    expect(result.errors?.[0]?.extensions?.code).toBe('BOOK_SOURCE_UNAVAILABLE');
    expect(cacheHardcoverBook).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family, and touches neither the catalog nor the database', async () => {
    const result = await run(imp);
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(books.getById).not.toHaveBeenCalled();
    expect(cacheHardcoverBook).not.toHaveBeenCalled();
  });
});

describe('addToShelf', () => {
  const add = (shelf = 'CURRENTLY_READING') =>
    `mutation { addToShelf(profileId: "p-1", bookId: "b-1", shelf: ${shelf}) {
      id profileId shelf dateStarted tags book { id title sourceId seriesPosition } } }`;
  const entry = {
    id: 'e-1',
    profileId: 'p-1',
    shelf: 'currently-reading',
    rating: null,
    review: null,
    dateAdded: '2026-11-08',
    dateStarted: '2026-11-08',
    dateRead: null,
    readCount: 1,
    currentPage: null,
    currentPercent: null,
    owned: false,
    tags: [],
    book: { id: 'b-1', sourceId: null, title: 'My Book', authors: ['A'], seriesPosition: 2.5 },
  };

  it('shelves for the profile and book named, in the caller’s family, using the stored shelf value', async () => {
    addToShelf.mockResolvedValue(entry);
    const result = await run(add(), { familyId: 'family-1' });
    expect(result.errors).toBeUndefined();
    expect(addToShelf).toHaveBeenCalledWith(db, 'family-1', 'p-1', 'b-1', 'currently-reading', 'today', undefined);
    expect(result.data).toEqual({
      addToShelf: {
        id: 'e-1',
        profileId: 'p-1',
        shelf: 'CURRENTLY_READING',
        dateStarted: '2026-11-08',
        tags: [],
        // A hand-entered book has no catalog id.
        book: { id: 'b-1', title: 'My Book', sourceId: null, seriesPosition: 2.5 },
      },
    });
  });

  it('is NOT_FOUND for a profile outside the family or a missing book', async () => {
    addToShelf.mockResolvedValue(undefined);
    const result = await run(add('READ'), { familyId: 'family-1' });
    expect(result.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('refuses a shelf that is not one of the three', async () => {
    const result = await run(add('FAVORITES'), { familyId: 'family-1' });
    expect(result.errors).toBeDefined();
    expect(addToShelf).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    const result = await run(add());
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(addToShelf).not.toHaveBeenCalled();
  });

  it('needs no parent unlock: any signed-in family member can shelve', async () => {
    addToShelf.mockResolvedValue(entry);
    const result = await run(add(), { familyId: 'family-1', isParent: false });
    expect(result.errors).toBeUndefined();
  });

  describe('when the book was finished', () => {
    const addRead = (args = '', shelf = 'READ') =>
      `mutation { addToShelf(profileId: "p-1", bookId: "b-1", shelf: ${shelf}${args}) { id } }`;
    const codeOf = async (source: string) =>
      (await run(source, { familyId: 'family-1' })).errors?.[0]?.extensions?.code;

    it.each([
      ['nothing is said', '', 'today'],
      ['the date is blank', ', dateRead: " "', 'today'],
      ['dateUnknown is false', ', dateUnknown: false', 'today'],
      ['a date is given', ', dateRead: " 2004-06-01 "', { dateRead: '2004-06-01' }],
      ['the date is unknown', ', dateUnknown: true', 'unknown'],
    ])('passes it on when %s', async (_name, args, finish) => {
      addToShelf.mockResolvedValue(entry);
      expect(await codeOf(addRead(args))).toBeUndefined();
      expect(addToShelf).toHaveBeenCalledWith(db, 'family-1', 'p-1', 'b-1', 'read', finish, undefined);
    });

    it.each([
      ['both a date and unknown', addRead(', dateRead: "2004-06-01", dateUnknown: true')],
      ['a date for another shelf', addRead(', dateRead: "2004-06-01"', 'TO_READ')],
      ['unknown for another shelf', addRead(', dateUnknown: true', 'CURRENTLY_READING')],
      ['a date that is not a real one', addRead(', dateRead: "2004-02-30"')],
    ])('refuses %s as BAD_USER_INPUT, without touching the database', async (_name, source) => {
      expect(await codeOf(source)).toBe('BAD_USER_INPUT');
      expect(addToShelf).not.toHaveBeenCalled();
    });

    it('reports a future date as BAD_USER_INPUT', async () => {
      addToShelf.mockRejectedValue(new DateInFutureError());
      expect(await codeOf(addRead(', dateRead: "2999-01-01"'))).toBe('BAD_USER_INPUT');
    });

    it('does not dress an unexpected failure up as a user error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      addToShelf.mockRejectedValue(new Error('connection reset'));
      expect(await codeOf(addRead())).not.toBe('BAD_USER_INPUT');
    });
  });
});

describe('the read the caller was shown', () => {
  const family = { familyId: 'family-1' };
  const move = (args: string) =>
    `mutation { addToShelf(profileId: "p-1", bookId: "b-1", shelf: TO_READ${args}) { id } }`;
  const seenRead = () => addToShelf.mock.calls[0]![6];
  const seenDates = () => removeRead.mock.calls[0]![3];

  beforeEach(() => {
    addToShelf.mockResolvedValue({ id: 'e-1' });
    removeRead.mockResolvedValue({ id: 'e-1' });
  });

  it.each([
    ['left out', '', undefined],
    ['null', ', seenRead: null', null],
    [
      'a read',
      ', seenRead: { id: "r-1", dateRead: "2026-02-14" }',
      { id: 'r-1', dateStarted: null, dateRead: '2026-02-14' },
    ],
  ])('reaches addToShelf as %s is sent', async (_name, args, expected) => {
    expect((await run(move(args), family)).errors).toBeUndefined();
    expect(seenRead()).toEqual(expected);
  });

  it('is left out, not null, when the variable is declared and not given', async () => {
    const source = `mutation M($seenRead: SeenReadInput) {
      addToShelf(profileId: "p-1", bookId: "b-1", shelf: TO_READ, seenRead: $seenRead) { id } }`;
    expect((await run(source, family)).errors).toBeUndefined();
    expect(seenRead()).toBeUndefined();
  });

  it.each([
    ['left out', '', undefined],
    ['null', ', seenDates: null', undefined],
    ['dates', ', seenDates: { dateStarted: "2026-02-01" }', { dateStarted: '2026-02-01', dateRead: null }],
  ])('reaches removeRead when %s is sent', async (_name, args, expected) => {
    expect((await run(`mutation { removeRead(readId: "r-1"${args}) { id } }`, family)).errors).toBeUndefined();
    expect(seenDates()).toEqual(expected);
  });

  it.each([
    ['addToShelf', addToShelf, move('')],
    ['removeRead', removeRead, 'mutation { removeRead(readId: "r-1") { id } }'],
  ])('has %s report a refusal as CONFLICT, with its message', async (_name, core, source) => {
    core.mockRejectedValue(new ReadConflictError('It has changed'));
    const result = await run(source, family);
    expect(result.errors?.[0]).toMatchObject({ message: 'It has changed', extensions: { code: 'CONFLICT' } });
  });
});

describe('setDateRead', () => {
  const set = (args = '') => `mutation { setDateRead(shelfEntryId: "e-1"${args}) { dateRead } }`;
  const family = { familyId: 'family-1' };
  const codeOf = async (source: string) => (await run(source, family)).errors?.[0]?.extensions?.code;

  it('saves the date in the caller’s family', async () => {
    setDateRead.mockResolvedValue({ id: 'e-1', dateRead: '2004-06-01' });
    const result = await run(set(', dateRead: " 2004-06-01 "'), family);
    expect(result.data).toEqual({ setDateRead: { dateRead: '2004-06-01' } });
    expect(setDateRead).toHaveBeenCalledWith(db, 'family-1', 'e-1', '2004-06-01');
  });

  it.each(['', ', dateRead: null', ', dateRead: " "'])('clears the date with %j', async (args) => {
    setDateRead.mockResolvedValue({ id: 'e-1', dateRead: null });
    const result = await run(set(args), family);
    expect(result.data).toEqual({ setDateRead: { dateRead: null } });
    expect(setDateRead).toHaveBeenCalledWith(db, 'family-1', 'e-1', null);
  });

  it('refuses a date that is not a real one, without touching the database', async () => {
    expect(await codeOf(set(', dateRead: "2004-02-30"'))).toBe('BAD_USER_INPUT');
    expect(setDateRead).not.toHaveBeenCalled();
  });

  it.each([
    ['a future date', new DateInFutureError()],
    ['a book that is not on Read', new NotOnReadShelfError()],
  ])('reports %s as BAD_USER_INPUT', async (_name, error) => {
    setDateRead.mockRejectedValue(error);
    expect(await codeOf(set(', dateRead: "2004-06-01"'))).toBe('BAD_USER_INPUT');
  });

  it('is NOT_FOUND for an entry outside the family', async () => {
    setDateRead.mockResolvedValue(undefined);
    expect(await codeOf(set())).toBe('NOT_FOUND');
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    const result = await run(set());
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(setDateRead).not.toHaveBeenCalled();
  });
});

describe('setReadingDates', () => {
  const set = (args = '') => `mutation { setReadingDates(shelfEntryId: "e-1"${args}) { dateStarted dateRead } }`;
  const family = { familyId: 'family-1' };
  const codeOf = async (source: string) => (await run(source, family)).errors?.[0]?.extensions?.code;
  const saved = { id: 'e-1', dateStarted: '2026-02-01', dateRead: null };
  const sent = () => setReadingDates.mock.calls[0]![3];

  it('saves both dates, trimmed, in the caller’s family', async () => {
    setReadingDates.mockResolvedValue(saved);
    const result = await run(set(', dateStarted: " 2026-02-01 ", dateRead: "2026-02-14"'), family);
    expect(result.data).toEqual({ setReadingDates: { dateStarted: '2026-02-01', dateRead: null } });
    expect(setReadingDates).toHaveBeenCalledWith(db, 'family-1', 'e-1', {
      dateStarted: '2026-02-01',
      dateRead: '2026-02-14',
    });
  });

  it('leaves a date that is left out as it is', async () => {
    setReadingDates.mockResolvedValue(saved);
    await run(set(', dateStarted: "2026-02-01"'), family);
    expect(sent()).toEqual({ dateStarted: '2026-02-01', dateRead: undefined });
  });

  it.each(['null', '""', '" "'])('clears a date given as %s', async (empty) => {
    setReadingDates.mockResolvedValue(saved);
    await run(set(`, dateStarted: ${empty}, dateRead: ${empty}`), family);
    expect(sent()).toEqual({ dateStarted: null, dateRead: null });
  });

  it.each(['dateStarted', 'dateRead'])(
    'refuses a %s that is not a real date, without touching the database',
    async (name) => {
      expect(await codeOf(set(`, ${name}: "2026-02-30"`))).toBe('BAD_USER_INPUT');
      expect(setReadingDates).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a future date', new DateInFutureError('started')],
    ['a finish date on a book not on Read', new NotOnReadShelfError()],
    ['a book on Want to read', new NotStartedError()],
    ['a start after the finish', new StartAfterFinishError('2026-02-15', '2026-02-14', 'start')],
  ])('reports %s as BAD_USER_INPUT with its message', async (_name, error) => {
    setReadingDates.mockRejectedValue(error);
    const result = await run(set(', dateStarted: "2026-02-15"'), family);
    expect(result.errors?.[0]).toMatchObject({ message: error.message, extensions: { code: 'BAD_USER_INPUT' } });
  });

  it('does not dress an unexpected failure up as a user error', async () => {
    setReadingDates.mockRejectedValue(new Error('connection reset'));
    expect(await codeOf(set())).not.toBe('BAD_USER_INPUT');
  });

  it('is NOT_FOUND for an entry outside the family', async () => {
    setReadingDates.mockResolvedValue(undefined);
    expect(await codeOf(set())).toBe('NOT_FOUND');
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    const result = await run(set());
    expect(result.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(setReadingDates).not.toHaveBeenCalled();
  });
});

describe('reads', () => {
  const family = { familyId: 'family-1' };
  const saved = { id: 'e-1', reads: [{ id: 'r-1', dateStarted: null, dateRead: '2026-02-14' }] };
  const dates = 'dateStarted: " 2026-02-01 ", dateRead: ""';
  const changes = { dateStarted: '2026-02-01', dateRead: null };

  const mutations: [string, ReturnType<typeof vi.fn>, string, unknown[]][] = [
    ['readAgain', readAgain, 'readAgain(shelfEntryId: "e-1")', ['e-1']],
    ['stopReadingAgain', stopReadingAgain, 'stopReadingAgain(shelfEntryId: "e-1")', ['e-1']],
    ['addRead', addRead, `addRead(shelfEntryId: "e-1", ${dates})`, ['e-1', changes]],
    ['setReadDates', updateRead, `setReadDates(readId: "r-1", ${dates})`, ['r-1', changes]],
    ['removeRead', removeRead, 'removeRead(readId: "r-1")', ['r-1', undefined]],
  ];
  const send = (call: string, context: Partial<Context> = family) =>
    run(`mutation { ${call} { id reads { id dateStarted dateRead } } }`, context);

  it.each(mutations)(
    '%s acts in the caller’s family and returns the entry with its reads',
    async (name, core, call, args) => {
      core.mockResolvedValue(saved);
      const result = await send(call);
      expect(result.data).toEqual({ [name]: saved });
      expect(core).toHaveBeenCalledWith(db, 'family-1', ...args);
    },
  );

  it.each(mutations)('%s is NOT_FOUND for what is not the family’s', async (_name, core, call) => {
    core.mockResolvedValue(undefined);
    expect((await send(call)).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it.each(mutations)('%s is FORBIDDEN before there is a family', async (_name, core, call) => {
    expect((await send(call, {})).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(core).not.toHaveBeenCalled();
  });

  it.each([
    ['addRead', addRead, 'addRead(shelfEntryId: "e-1", dateRead: "2026-02-30")'],
    ['setReadDates', updateRead, 'setReadDates(readId: "r-1", dateStarted: "yesterday")'],
  ])('%s refuses what is not a real date, without touching the database', async (_name, core, call) => {
    expect((await send(call)).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(core).not.toHaveBeenCalled();
  });

  it.each([
    ['a future date', new DateInFutureError(), 'BAD_USER_INPUT'],
    ['a start after the finish', new StartAfterFinishError('2026-02-15', '2026-02-14', 'both'), 'BAD_USER_INPUT'],
    ['a book not finished', new NotFinishedError(), 'BAD_USER_INPUT'],
    ['a book not being read again', new NotReadingAgainError(), 'BAD_USER_INPUT'],
    ['too many reads', new TooManyReadsError(), 'LIMIT_REACHED'],
  ])('reports %s with its message', async (_name, error, code) => {
    addRead.mockRejectedValue(error);
    const result = await send('addRead(shelfEntryId: "e-1")');
    expect(result.errors?.[0]).toMatchObject({ message: error.message, extensions: { code } });
  });

  it('does not dress an unexpected failure up as a user error', async () => {
    removeRead.mockRejectedValue(new Error('connection reset'));
    expect((await send('removeRead(readId: "r-1")')).errors?.[0]?.extensions?.code).toBeUndefined();
  });
});

describe('undoMove', () => {
  const family = { familyId: 'family-1' };
  const entryId = '11111111-1111-4111-8111-111111111111';
  const readId = '22222222-2222-4222-8222-222222222222';
  const before = `{ shelf: READ, dateRead: "2026-02-14", currentPage: 7, reads: [{ id: "${readId}", dateRead: "2026-02-14" }] }`;
  const after = '{ shelf: TO_READ, reads: [] }';
  const undo = (args: { id?: string; before?: string; after?: string } = {}) =>
    `mutation { undoMove(shelfEntryId: "${args.id ?? entryId}", before: ${args.before ?? before}, after: ${args.after ?? after}) { id } }`;
  const codeOf = async (source: string, context: Partial<Context> = family) =>
    (await run(source, context)).errors?.[0]?.extensions?.code;

  it('passes both states to core, within the caller’s family, with what was left out as null', async () => {
    undoMove.mockResolvedValue({ id: entryId });

    expect((await run(undo(), family)).data).toEqual({ undoMove: { id: entryId } });
    expect(undoMove).toHaveBeenCalledExactlyOnceWith(
      db,
      'family-1',
      entryId,
      {
        shelf: 'read',
        dateStarted: null,
        dateRead: '2026-02-14',
        currentPage: 7,
        currentPercent: null,
        reads: [{ id: readId, dateStarted: null, dateRead: '2026-02-14' }],
      },
      { shelf: 'to-read', dateStarted: null, dateRead: null, currentPage: null, currentPercent: null, reads: [] },
    );
  });

  it('passes a percentage to core', async () => {
    undoMove.mockResolvedValue({ id: entryId });

    await run(undo({ before: '{ shelf: TO_READ, currentPercent: 40, reads: [] }' }), family);

    expect(undoMove.mock.calls[0]![3]).toMatchObject({ currentPage: null, currentPercent: 40 });
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    expect(await codeOf(undo(), {})).toBe('FORBIDDEN');
    expect(undoMove).not.toHaveBeenCalled();
  });

  it.each([
    ['an entry id that is not a UUID', undo({ id: 'e-1' })],
    ['a read id that is not a UUID', undo({ before: '{ shelf: READ, reads: [{ id: "r-1" }] }' })],
    ['a day that does not exist', undo({ before: '{ shelf: READ, dateStarted: "2026-02-30", reads: [] }' })],
    ['a date that is not one', undo({ after: '{ shelf: READ, dateRead: "yesterday", reads: [] }' })],
    [
      'a read with a date that is not one',
      undo({ before: `{ shelf: READ, reads: [{ id: "${readId}", dateRead: "" }] }` }),
    ],
    ['a page below zero', undo({ before: '{ shelf: TO_READ, currentPage: -1, reads: [] }' })],
    ['a page past the last one', undo({ before: '{ shelf: TO_READ, currentPage: 100001, reads: [] }' })],
    [
      'more reads than a book can have',
      undo({ before: `{ shelf: READ, reads: [${`{ id: "${readId}" }`.repeat(101)}] }` }),
    ],
    ['a percentage below zero', undo({ before: '{ shelf: TO_READ, currentPercent: -1, reads: [] }' })],
    ['a percentage over 100', undo({ before: '{ shelf: TO_READ, currentPercent: 101, reads: [] }' })],
  ])('refuses %s as BAD_USER_INPUT, without touching the database', async (_name, source) => {
    expect(await codeOf(source)).toBe('BAD_USER_INPUT');
    expect(undoMove).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown shelf', undo({ before: '{ shelf: LENT, reads: [] }' })],
    ['a page that is not whole', undo({ before: '{ shelf: TO_READ, currentPage: 1.5, reads: [] }' })],
  ])('refuses %s before any resolver', async (_name, source) => {
    expect((await run(source, family)).errors).toBeDefined();
    expect(undoMove).not.toHaveBeenCalled();
  });

  it.each([
    ['a book changed since', new ReadConflictError('changed'), 'CONFLICT'],
    ['what no move does', new UndoRejectedError(), 'BAD_USER_INPUT'],
    ['a future date', new DateInFutureError(), 'BAD_USER_INPUT'],
    ['a start after the finish', new StartAfterFinishError('2026-02-15', '2026-02-14', 'both'), 'BAD_USER_INPUT'],
    ['a page past the end of the book', new ProgressRejectedError('This book has 10 pages'), 'BAD_USER_INPUT'],
    ['too many reads', new TooManyReadsError(), 'LIMIT_REACHED'],
  ])('reports %s with its message', async (_name, error, code) => {
    undoMove.mockRejectedValue(error);
    const result = await run(undo(), family);
    expect(result.errors?.[0]).toMatchObject({ message: error.message, extensions: { code } });
  });

  it('is NOT_FOUND for what is not the family’s', async () => {
    undoMove.mockResolvedValue(undefined);
    expect(await codeOf(undo())).toBe('NOT_FOUND');
  });
});

describe('undoRemoval', () => {
  const family = { familyId: 'family-1' };
  const undo = 'mutation { undoRemoval(profileId: "p-1", bookId: "b-1", shelfEntryId: "e-1") { id } }';

  it('puts the entry back within the caller’s family, without the PIN', async () => {
    undoRemoval.mockResolvedValue({ id: 'e-1' });

    expect((await run(undo, family)).data).toEqual({ undoRemoval: { id: 'e-1' } });
    expect(undoRemoval).toHaveBeenCalledExactlyOnceWith(db, 'family-1', 'p-1', 'b-1', 'e-1');
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    expect((await run(undo)).errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(undoRemoval).not.toHaveBeenCalled();
  });

  it('reports a refusal as CONFLICT with its message', async () => {
    undoRemoval.mockRejectedValue(new UndoRemovalRejectedError('This book can no longer be put back'));
    const result = await run(undo, family);
    expect(result.errors?.[0]).toMatchObject({
      message: 'This book can no longer be put back',
      extensions: { code: 'CONFLICT' },
    });
  });
});

describe('a start after the finish, from the other mutations', () => {
  const family = { familyId: 'family-1' };
  const refusal = new StartAfterFinishError('2026-02-15', '2026-02-14', 'finish');

  it.each([
    ['addToShelf', addToShelf, 'addToShelf(profileId: "p-1", bookId: "b-1", shelf: READ, dateRead: "2026-02-14")'],
    ['finishBook', finishEntry, 'finishBook(shelfEntryId: "e-1", dateRead: "2026-02-14")'],
    ['setDateRead', setDateRead, 'setDateRead(shelfEntryId: "e-1", dateRead: "2026-02-14")'],
  ])('is BAD_USER_INPUT from %s', async (_name, core, call) => {
    core.mockRejectedValue(refusal);
    const result = await run(`mutation { ${call} { id } }`, family);
    expect(result.errors?.[0]).toMatchObject({ message: refusal.message, extensions: { code: 'BAD_USER_INPUT' } });
  });
});

describe('Profile.shelf', () => {
  const q = (arg = '') => `{ profile(id: "p-1") { shelf${arg} { id book { title } } } }`;

  it('lists the profile’s shelf within the caller’s family, optionally one shelf', async () => {
    getProfile.mockResolvedValue({ id: 'p-1', name: 'Sam', emoji: null, color: null, isParent: false });
    listShelves.mockResolvedValue([{ id: 'e-1', profileId: 'p-1', book: { title: 'My Book' } }]);
    const all = await run(q(), { familyId: 'family-1' });
    expect(all.data).toEqual({ profile: { shelf: [{ id: 'e-1', book: { title: 'My Book' } }] } });
    expect(listShelves).toHaveBeenLastCalledWith(db, 'family-1', ['p-1'], undefined);

    await run(q('(shelf: TO_READ)'), { familyId: 'family-1' });
    expect(listShelves).toHaveBeenLastCalledWith(db, 'family-1', ['p-1'], 'to-read');
  });
});

describe('Profile.entry', () => {
  const query = '{ profile(id: "p-1") { entry(bookId: "b-1") { id } } }';

  beforeEach(() => {
    getProfile.mockResolvedValue({ id: 'p-1', name: 'Sam', emoji: null, color: null, isParent: false });
  });

  it('gives the profile’s entry for the book, looked up within the caller’s family', async () => {
    listEntriesOfBook.mockResolvedValue([{ id: 'e-1', profileId: 'p-1' }]);
    const result = await run(query, { familyId: 'family-1' });
    expect(result.data).toEqual({ profile: { entry: { id: 'e-1' } } });
    expect(listEntriesOfBook.mock.calls).toEqual([[db, 'family-1', ['p-1'], 'b-1']]);
  });

  it('is null for a book that is not on the shelf', async () => {
    listEntriesOfBook.mockResolvedValue([]);
    const result = await run(query, { familyId: 'family-1' });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ profile: { entry: null } });
  });

  it('gives each of several readers their own', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Test' });
    listProfiles.mockResolvedValue(['p-1', 'p-2', 'p-3'].map((id) => ({ id, name: id, isParent: false })));
    listEntriesOfBook.mockResolvedValue([
      { id: 'e-3', profileId: 'p-3' },
      { id: 'e-1', profileId: 'p-1' },
    ]);
    const result = await run('{ family { profiles { entry(bookId: "b-1") { id } } } }', { familyId: 'family-1' });
    expect(result.data).toEqual({
      family: { profiles: [{ entry: { id: 'e-1' } }, { entry: null }, { entry: { id: 'e-3' } }] },
    });
    expect(listEntriesOfBook).toHaveBeenCalledTimes(1);
  });
});

describe('goal and shelf for several readers', () => {
  const family = { familyId: 'family-1' };
  const readers = ['p-1', 'p-2', 'p-3'].map((id) => ({ id, name: id, emoji: null, color: null, isParent: false }));
  const goalFor = (profileId: string, year = 2026) => ({ profileId, year, target: year - 2000, booksRead: 0 });
  const entry = (id: string, profileId: string) => ({ id, profileId });
  const profiles = (fields: string) => `{ family { profiles { ${fields} } } }`;

  beforeEach(() => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Test' });
    listProfiles.mockResolvedValue(readers);
  });

  it('asks for every reader’s goal at once, and gives each their own or null', async () => {
    getGoals.mockResolvedValue([goalFor('p-3'), goalFor('p-1')]);
    const result = await run(profiles('goal { profileId }'), family);
    expect(result.data).toEqual({
      family: { profiles: [{ goal: { profileId: 'p-1' } }, { goal: null }, { goal: { profileId: 'p-3' } }] },
    });
    expect(getGoals.mock.calls).toEqual([[db, 'family-1', ['p-1', 'p-2', 'p-3'], undefined]]);
  });

  it('asks for every reader’s shelf at once, and keeps each one’s order', async () => {
    listShelves.mockResolvedValue([entry('e-3', 'p-3'), entry('e-2', 'p-1'), entry('e-1', 'p-1')]);
    const result = await run(profiles('shelf { id }'), family);
    expect(result.data).toEqual({
      family: { profiles: [{ shelf: [{ id: 'e-2' }, { id: 'e-1' }] }, { shelf: [] }, { shelf: [{ id: 'e-3' }] }] },
    });
    expect(listShelves.mock.calls).toEqual([[db, 'family-1', ['p-1', 'p-2', 'p-3'], undefined]]);
  });

  it('keeps two years in one request apart, and treats a null year as one left out', async () => {
    getGoals.mockImplementation(async (_db, _familyId, ids: string[], year?: number) =>
      ids.map((id) => goalFor(id, year)),
    );
    const result = await run(
      profiles('now: goal { year } same: goal(year: null) { year } old: goal(year: 2024) { year }'),
      family,
    );
    const answer = { now: { year: 2026 }, same: { year: 2026 }, old: { year: 2024 } };
    expect(result.data).toEqual({ family: { profiles: [answer, answer, answer] } });
    expect(getGoals.mock.calls.map((call) => call[3])).toEqual([undefined, 2024]);
  });

  it('keeps different shelves in one request apart', async () => {
    listShelves.mockImplementation(async (_db, _familyId, ids: string[], shelf?: string) =>
      ids.map((id) => entry(`${id} ${shelf ?? 'all'}`, id)),
    );
    const result = await run(profiles('all: shelf { id } read: shelf(shelf: READ) { id }'), family);
    expect(result.data).toMatchObject({
      family: { profiles: [{ all: [{ id: 'p-1 all' }], read: [{ id: 'p-1 read' }] }, {}, {}] },
    });
    expect(listShelves).toHaveBeenCalledTimes(2);
  });

  it('reports a failed batch on each reader’s field', async () => {
    getGoals.mockRejectedValue(new Error('the database is away'));
    const result = await run(profiles('id goal { year }'), family);
    expect(result.data).toEqual({ family: { profiles: readers.map(({ id }) => ({ id, goal: null })) } });
    expect(result.errors?.map((error) => [error.message, error.path])).toEqual(
      [0, 1, 2].map((place) => ['the database is away', ['family', 'profiles', place, 'goal']]),
    );
  });

  it('asks again after a later change in the same request', async () => {
    editProfile.mockResolvedValue(readers[0]);
    getGoals.mockResolvedValueOnce([goalFor('p-1', 2025)]).mockResolvedValueOnce([goalFor('p-1', 2026)]);
    const edit = 'editProfile(profileId: "p-1", name: "Sam", isParent: false) { goal { year } }';
    const result = await run(`mutation { first: ${edit} second: ${edit} }`, { ...family, isParent: true });
    expect(result.data).toEqual({ first: { goal: { year: 2025 } }, second: { goal: { year: 2026 } } });
  });
});

describe('rating, reviewing and finishing', () => {
  const entry = {
    id: 'e-1',
    profileId: 'p-1',
    shelf: 'read',
    rating: 4,
    review: 'Good',
    dateAdded: '2026-11-08',
    dateStarted: null,
    dateRead: '2026-11-09',
    readCount: 1,
    currentPage: null,
    currentPercent: null,
    owned: false,
    tags: [],
    book: { id: 'b-1', sourceId: null, title: 'My Book', authors: [] },
  };
  const family = { familyId: 'family-1' };
  const rate = (rating: string) => `mutation { rateBook(shelfEntryId: "e-1", rating: ${rating}) { rating } }`;
  const review = (text: string) =>
    `mutation { reviewBook(shelfEntryId: "e-1", review: ${JSON.stringify(text)}) { review } }`;
  const finish = (args = '') => `mutation { finishBook(shelfEntryId: "e-1"${args}) { shelf dateRead rating } }`;
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;

  describe('rateBook', () => {
    it.each([1, 3, 5])('rates %i in the caller’s family', async (n) => {
      rateEntry.mockResolvedValue({ ...entry, rating: n });
      const result = await run(rate(String(n)), family);
      expect(result.data).toEqual({ rateBook: { rating: n } });
      expect(rateEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', n);
    });

    it('clears the rating with null', async () => {
      rateEntry.mockResolvedValue({ ...entry, rating: null });
      await run(rate('null'), family);
      expect(rateEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', null);
    });

    it.each(['0', '6', '-1', '100'])('refuses %s as BAD_USER_INPUT, without touching the database', async (n) => {
      expect(code(await run(rate(n), family))).toBe('BAD_USER_INPUT');
      expect(rateEntry).not.toHaveBeenCalled();
    });

    it('is NOT_FOUND for an entry outside the family', async () => {
      rateEntry.mockResolvedValue(undefined);
      expect(code(await run(rate('3'), family))).toBe('NOT_FOUND');
    });

    it('is FORBIDDEN before there is a family, without touching the database', async () => {
      expect(code(await run(rate('3')))).toBe('FORBIDDEN');
      expect(rateEntry).not.toHaveBeenCalled();
    });
  });

  describe('reviewBook', () => {
    it('saves the trimmed text', async () => {
      reviewEntry.mockResolvedValue(entry);
      await run(review('  Loved it  '), family);
      expect(reviewEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', 'Loved it');
    });

    it('clears the review when it is blank', async () => {
      reviewEntry.mockResolvedValue({ ...entry, review: null });
      await run(review('   '), family);
      expect(reviewEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', null);
    });

    it('accepts 5000 characters and refuses 5001', async () => {
      reviewEntry.mockResolvedValue(entry);
      expect((await run(review('x'.repeat(5000)), family)).errors).toBeUndefined();
      reviewEntry.mockClear();
      expect(code(await run(review('x'.repeat(5001)), family))).toBe('BAD_USER_INPUT');
      expect(reviewEntry).not.toHaveBeenCalled();
    });

    it('is NOT_FOUND for an entry outside the family, and FORBIDDEN with no family', async () => {
      reviewEntry.mockResolvedValue(undefined);
      expect(code(await run(review('hi'), family))).toBe('NOT_FOUND');
      reviewEntry.mockClear();
      expect(code(await run(review('hi')))).toBe('FORBIDDEN');
      expect(reviewEntry).not.toHaveBeenCalled();
    });
  });

  describe('finishBook', () => {
    it('finishes with no date or rating, leaving both to the data layer', async () => {
      finishEntry.mockResolvedValue(entry);
      const result = await run(finish(), family);
      expect(result.data).toEqual({ finishBook: { shelf: 'READ', dateRead: '2026-11-09', rating: 4 } });
      expect(finishEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', { dateRead: undefined, rating: undefined });
    });

    it('passes the date and rating given', async () => {
      finishEntry.mockResolvedValue(entry);
      await run(finish(', dateRead: " 2025-02-28 ", rating: 5'), family);
      expect(finishEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1', { dateRead: '2025-02-28', rating: 5 });
    });

    it.each([
      '2026-02-30',
      '2026-13-01',
      '26-1-1',
      'yesterday',
      '2026-11-08T10:00:00Z',
      '0001-01-01',
      "2026-01-01'; --",
    ])('refuses the date %j as BAD_USER_INPUT, without touching the database', async (date) => {
      expect(code(await run(finish(`, dateRead: ${JSON.stringify(date)}`), family))).toBe('BAD_USER_INPUT');
      expect(finishEntry).not.toHaveBeenCalled();
    });

    it('accepts 29 February in a leap year', async () => {
      finishEntry.mockResolvedValue(entry);
      expect((await run(finish(', dateRead: "2024-02-29"'), family)).errors).toBeUndefined();
    });

    it('refuses a rating out of range', async () => {
      expect(code(await run(finish(', rating: 9'), family))).toBe('BAD_USER_INPUT');
      expect(finishEntry).not.toHaveBeenCalled();
    });

    it('reports a future date as BAD_USER_INPUT', async () => {
      finishEntry.mockRejectedValue(new DateInFutureError());
      expect(code(await run(finish(', dateRead: "2999-01-01"'), family))).toBe('BAD_USER_INPUT');
    });

    it('does not dress an unexpected failure up as a user error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      finishEntry.mockRejectedValue(new Error('connection reset'));
      expect(code(await run(finish(), family))).not.toBe('BAD_USER_INPUT');
    });

    it('is NOT_FOUND for an entry outside the family, and FORBIDDEN with no family', async () => {
      finishEntry.mockResolvedValue(undefined);
      expect(code(await run(finish(), family))).toBe('NOT_FOUND');
      finishEntry.mockClear();
      expect(code(await run(finish()))).toBe('FORBIDDEN');
      expect(finishEntry).not.toHaveBeenCalled();
    });
  });

  describe('logProgress', () => {
    const log = (args: string) => `mutation { logProgress(shelfEntryId: "e-1", ${args}) { shelf currentPage } }`;
    const moved = { ...entry, shelf: 'currently-reading', currentPage: 50 };

    it('logs pages read, with the source as the stored value', async () => {
      logProgress.mockResolvedValue(moved);
      const result = await run(log('pagesRead: 30, source: WEB'), family);
      expect(result.data).toEqual({ logProgress: { shelf: 'CURRENTLY_READING', currentPage: 50 } });
      expect(logProgress).toHaveBeenCalledWith(db, 'family-1', 'e-1', { pagesRead: 30, source: 'web' });
    });

    it.each(['ALEXA', 'WIDGET'])('refuses %s as a source', async (source) => {
      const result = await run(log(`page: 10, source: ${source}`), family);

      expect(result.errors?.[0]?.message).toContain(`"${source}" does not exist in "ProgressSource" enum`);
      expect(logProgress).not.toHaveBeenCalled();
    });

    it('logs a page', async () => {
      logProgress.mockResolvedValue(moved);
      await run(log('page: 120, source: WEB'), family);
      expect(logProgress).toHaveBeenCalledWith(db, 'family-1', 'e-1', { page: 120, source: 'web' });
    });

    it('accepts page 0, a reset', async () => {
      logProgress.mockResolvedValue(moved);
      expect((await run(log('page: 0, source: WEB'), family)).errors).toBeUndefined();
      expect(logProgress).toHaveBeenCalledWith(db, 'family-1', 'e-1', { page: 0, source: 'web' });
    });

    it.each([0, 100])('logs %i percent', async (percent) => {
      logProgress.mockResolvedValue(moved);

      await run(log(`percent: ${percent}, source: WEB`), family);

      expect(logProgress).toHaveBeenCalledWith(db, 'family-1', 'e-1', { percent, source: 'web' });
    });

    it.each([-1, 101, 12.5])('refuses %d percent in the words the reader sees', async (percent) => {
      const result = await run(log(`percent: ${percent}, source: WEB`), family);

      expect(result.errors?.[0]).toMatchObject({
        message: 'The percentage must be a whole number from 0 to 100',
        extensions: { code: 'BAD_USER_INPUT' },
      });
      expect(logProgress).not.toHaveBeenCalled();
    });

    it('returns the percentage of an entry', async () => {
      logProgress.mockResolvedValue({ ...moved, currentPage: null, currentPercent: 40 });

      const result = await run(
        'mutation { logProgress(shelfEntryId: "e-1", percent: 40, source: WEB) { currentPercent } }',
        family,
      );

      expect(result.data).toEqual({ logProgress: { currentPercent: 40 } });
    });

    it.each([
      ['neither', 'source: WEB'],
      ['a page and a percentage', 'page: 10, percent: 5, source: WEB'],
      ['pages read and a percentage', 'pagesRead: 10, percent: 5, source: WEB'],
      ['both', 'page: 10, pagesRead: 5, source: WEB'],
      ['a negative page', 'page: -1, source: WEB'],
      ['a page beyond the cap', 'page: 100001, source: WEB'],
      ['zero pages read', 'pagesRead: 0, source: WEB'],
      ['negative pages read', 'pagesRead: -5, source: WEB'],
      ['pages read beyond the cap', 'pagesRead: 100001, source: WEB'],
    ])('refuses %s as BAD_USER_INPUT, without touching the database', async (_name, args) => {
      expect(code(await run(log(args), family))).toBe('BAD_USER_INPUT');
      expect(logProgress).not.toHaveBeenCalled();
    });

    it('refuses an unknown source at validation', async () => {
      expect((await run(log('pagesRead: 5, source: CARRIER_PIGEON'), family)).errors).toBeDefined();
      expect(logProgress).not.toHaveBeenCalled();
    });

    it('reports a finished book or a page past the end as BAD_USER_INPUT, with the reason', async () => {
      logProgress.mockRejectedValue(new ProgressRejectedError('This book has 120 pages'));
      const result = await run(log('page: 500, source: WEB'), family);
      expect(code(result)).toBe('BAD_USER_INPUT');
      expect(result.errors?.[0]?.message).toBe('This book has 120 pages');
    });

    it('does not dress an unexpected failure up as a user error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      logProgress.mockRejectedValue(new Error('connection reset'));
      expect(code(await run(log('pagesRead: 5, source: WEB'), family))).not.toBe('BAD_USER_INPUT');
    });

    it('is NOT_FOUND for an entry outside the family, and FORBIDDEN with no family', async () => {
      logProgress.mockResolvedValue(undefined);
      expect(code(await run(log('pagesRead: 5, source: WEB'), family))).toBe('NOT_FOUND');
      logProgress.mockClear();
      expect(code(await run(log('pagesRead: 5, source: WEB')))).toBe('FORBIDDEN');
      expect(logProgress).not.toHaveBeenCalled();
    });
  });
});

describe('reading goals', () => {
  const family = { familyId: 'family-1' };
  const goal = { profileId: 'p-1', year: 2026, target: 30, booksRead: 7 };
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;
  const set = (year: number, target: number) =>
    `mutation { setGoal(profileId: "p-1", year: ${year}, target: ${target}) { profileId year target booksRead } }`;

  describe('setGoal', () => {
    it('sets the goal for the profile, in the caller’s family, and returns the progress', async () => {
      setGoal.mockResolvedValue(goal);
      const result = await run(set(2026, 30), family);
      expect(result.data).toEqual({ setGoal: goal });
      expect(setGoal).toHaveBeenCalledWith(db, 'family-1', 'p-1', 2026, 30);
    });

    it.each([
      [2026, 1],
      [2026, 1000],
      [2000, 5],
      [2100, 5],
    ])('accepts year %i with target %i', async (year, target) => {
      setGoal.mockResolvedValue(goal);
      expect((await run(set(year, target), family)).errors).toBeUndefined();
    });

    it.each([
      ['a target of 0', 2026, 0],
      ['a negative target', 2026, -1],
      ['a target over 1000', 2026, 1001],
      ['a year before 2000', 1999, 5],
      ['a year after 2100', 2101, 5],
      ['an absurd year', 2147483647, 5],
    ])('refuses %s as BAD_USER_INPUT, without touching the database', async (_name, year, target) => {
      expect(code(await run(set(year, target), family))).toBe('BAD_USER_INPUT');
      expect(setGoal).not.toHaveBeenCalled();
    });

    it('is NOT_FOUND for a profile outside the family, and FORBIDDEN with no family', async () => {
      setGoal.mockResolvedValue(undefined);
      expect(code(await run(set(2026, 30), family))).toBe('NOT_FOUND');
      setGoal.mockClear();
      expect(code(await run(set(2026, 30)))).toBe('FORBIDDEN');
      expect(setGoal).not.toHaveBeenCalled();
    });
  });

  describe('Profile.goal', () => {
    const q = (arg = '') => `{ profile(id: "p-1") { goal${arg} { year target booksRead } } }`;
    const profile = { id: 'p-1', name: 'Sam', emoji: null, color: null, isParent: false };

    it('reads the goal for the current year when no year is given', async () => {
      getProfile.mockResolvedValue(profile);
      getGoals.mockResolvedValue([goal]);
      const result = await run(q(), family);
      expect(result.data).toEqual({ profile: { goal: { year: 2026, target: 30, booksRead: 7 } } });
      expect(getGoals).toHaveBeenCalledWith(db, 'family-1', ['p-1'], undefined);
    });

    it('reads the year asked for', async () => {
      getProfile.mockResolvedValue(profile);
      getGoals.mockResolvedValue([goal]);
      await run(q('(year: 2025)'), family);
      expect(getGoals).toHaveBeenCalledWith(db, 'family-1', ['p-1'], 2025);
    });

    it('is null when no goal is set', async () => {
      getProfile.mockResolvedValue(profile);
      getGoals.mockResolvedValue([]);
      expect((await run(q(), family)).data).toEqual({ profile: { goal: null } });
    });

    it('refuses an out-of-range year, without touching the database', async () => {
      getProfile.mockResolvedValue(profile);
      expect(code(await run(q('(year: 2147483647)'), family))).toBe('BAD_USER_INPUT');
      expect(getGoals).not.toHaveBeenCalled();
    });
  });
});

describe('addManualBook', () => {
  const family = { familyId: 'family-1' };
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;
  const add = (fields: string) =>
    `mutation { addManualBook(input: { ${fields} }) { id sourceId title authors subtitle pages releaseYear isbn13 isbn10 publisher description coverUrl } }`;
  const base = 'title: "Homemade", authors: ["Me"]';

  it('stores the book and returns it with our id and no catalog id, trimmed', async () => {
    addManualBook.mockResolvedValue('book-uuid');
    const result = await run(
      add(
        'title: "  Homemade  ", authors: [" Me ", "You"], subtitle: " A tale ", pages: 120, releaseYear: 2020, publisher: " Home Press "',
      ),
      family,
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      addManualBook: {
        id: 'book-uuid',
        sourceId: null,
        title: 'Homemade',
        authors: ['Me', 'You'],
        subtitle: 'A tale',
        pages: 120,
        releaseYear: 2020,
        isbn13: null,
        isbn10: null,
        publisher: 'Home Press',
        description: null,
        coverUrl: null,
      },
    });
    // Blank and missing fields are left out, not passed as undefined or empty.
    expect(addManualBook).toHaveBeenCalledWith(db, {
      title: 'Homemade',
      authors: ['Me', 'You'],
      subtitle: 'A tale',
      pages: 120,
      releaseYear: 2020,
      publisher: 'Home Press',
    });
  });

  it('treats blank optional fields as not given', async () => {
    addManualBook.mockResolvedValue('book-uuid');
    await run(add(`${base}, subtitle: "  ", publisher: "", description: " ", isbn13: " "`), family);
    expect(addManualBook).toHaveBeenCalledWith(db, { title: 'Homemade', authors: ['Me'] });
  });

  it('normalises ISBNs: hyphens and spaces dropped, a trailing x upper-cased', async () => {
    addManualBook.mockResolvedValue('book-uuid');
    await run(add(`${base}, isbn13: "978-0-545-58160-8", isbn10: "0 8044 2957 x"`), family);
    expect(addManualBook).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ isbn13: '9780545581608', isbn10: '080442957X' }),
    );
  });

  it.each([
    ['a blank title', 'title: "  ", authors: ["Me"]'],
    ['a title over 300 characters', `title: "${'x'.repeat(301)}", authors: ["Me"]`],
    ['no authors', 'title: "T", authors: []'],
    ['a blank author', 'title: "T", authors: [" "]'],
    ['more than 10 authors', `title: "T", authors: [${Array(11).fill('"A"').join(',')}]`],
    ['an author over 200 characters', `title: "T", authors: ["${'x'.repeat(201)}"]`],
    ['a subtitle over 300 characters', `${base}, subtitle: "${'x'.repeat(301)}"`],
    ['a publisher over 200 characters', `${base}, publisher: "${'x'.repeat(201)}"`],
    ['a description over 5000 characters', `${base}, description: "${'x'.repeat(5001)}"`],
    ['zero pages', `${base}, pages: 0`],
    ['pages over the cap', `${base}, pages: 100001`],
    ['a release year before 1000', `${base}, releaseYear: 999`],
    ['a release year after 2100', `${base}, releaseYear: 2101`],
    ['a short ISBN-13', `${base}, isbn13: "12345"`],
    ['an ISBN-13 with letters', `${base}, isbn13: "97805455816XX"`],
    ['an ISBN-10 with an X in the middle', `${base}, isbn10: "08X4429570"`],
  ])('refuses %s as BAD_USER_INPUT, storing nothing', async (_name, fields) => {
    expect(code(await run(add(fields), family))).toBe('BAD_USER_INPUT');
    expect(addManualBook).not.toHaveBeenCalled();
  });

  it('accepts the limits themselves', async () => {
    addManualBook.mockResolvedValue('book-uuid');
    const fields = `title: "${'x'.repeat(300)}", authors: [${Array(10).fill('"A"').join(',')}], pages: 100000, releaseYear: 1000, description: "${'x'.repeat(5000)}"`;
    expect((await run(add(fields), family)).errors).toBeUndefined();
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    expect(code(await run(add(base)))).toBe('FORBIDDEN');
    expect(addManualBook).not.toHaveBeenCalled();
  });
});

describe('editManualBook', () => {
  const family = { familyId: 'family-1' };
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;
  const edit = (fields: string) =>
    `mutation { editManualBook(bookId: "book-1", input: { ${fields} }) { id title subtitle pages isbn13 } }`;
  const base = 'title: "Homemade", authors: ["Me"]';

  it('changes the book for the caller’s own family and returns it as stored', async () => {
    editManualBook.mockResolvedValue(true);
    getBook.mockResolvedValue({
      id: 'book-1',
      title: 'Homemade',
      subtitle: null,
      authors: ['Me'],
      pages: 12,
      isbn13: '9780545581608',
    });
    const result = await run(edit('title: " Homemade ", authors: [" Me "], pages: 12, subtitle: "  "'), family);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      editManualBook: { id: 'book-1', title: 'Homemade', subtitle: null, pages: 12, isbn13: '9780545581608' },
    });
    expect(editManualBook).toHaveBeenCalledWith(db, 'family-1', 'book-1', {
      title: 'Homemade',
      authors: ['Me'],
      pages: 12,
    });
  });

  it('answers NOT_FOUND for a book it may not change, without reading it', async () => {
    editManualBook.mockResolvedValue(false);
    const result = await run(edit(base), family);
    expect(code(result)).toBe('NOT_FOUND');
    expect(result.errors?.[0]?.message).toBe('Book not found');
    expect(getBook).not.toHaveBeenCalled();
  });

  it.each([
    ['a blank title', 'title: " ", authors: ["Me"]'],
    ['no authors', 'title: "T", authors: []'],
    ['zero pages', `${base}, pages: 0`],
    ['a description over 5000 characters', `${base}, description: "${'x'.repeat(5001)}"`],
  ])('refuses %s as BAD_USER_INPUT, changing nothing', async (_name, fields) => {
    expect(code(await run(edit(fields), family))).toBe('BAD_USER_INPUT');
    expect(editManualBook).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    expect(code(await run(edit(base)))).toBe('FORBIDDEN');
    expect(editManualBook).not.toHaveBeenCalled();
  });
});

describe('removeFromShelf', () => {
  const remove = 'mutation { removeFromShelf(shelfEntryId: "e-1") }';
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;

  it('removes the entry for an unlocked parent, in the caller’s family', async () => {
    removeEntry.mockResolvedValue(true);
    const result = await run(remove, { familyId: 'family-1', isParent: true });
    expect(result.data).toEqual({ removeFromShelf: true });
    expect(removeEntry).toHaveBeenCalledWith(db, 'family-1', 'e-1');
  });

  it('is FORBIDDEN for a signed-in family member who has not unlocked, without touching the database', async () => {
    const result = await run(remove, { familyId: 'family-1', isParent: false });
    expect(code(result)).toBe('FORBIDDEN');
    expect(removeEntry).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family', async () => {
    expect(code(await run(remove))).toBe('FORBIDDEN');
    expect(removeEntry).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for an entry outside the family or already removed', async () => {
    removeEntry.mockResolvedValue(false);
    expect(code(await run(remove, { familyId: 'family-1', isParent: true }))).toBe('NOT_FOUND');
  });
});

describe('exportGoodreadsCsv', () => {
  const exportCsv = 'mutation { exportGoodreadsCsv(profileId: "p-1") }';
  const code = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;

  it('returns the file for an unlocked parent, in the caller’s family', async () => {
    exportGoodreadsCsv.mockResolvedValue('Title\n');
    const result = await run(exportCsv, { familyId: 'family-1', isParent: true });
    expect(result.data).toEqual({ exportGoodreadsCsv: 'Title\n' });
    expect(exportGoodreadsCsv).toHaveBeenCalledWith(db, 'family-1', 'p-1');
  });

  it('is FORBIDDEN for a signed-in family member who has not unlocked, without touching the database', async () => {
    expect(code(await run(exportCsv, { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(exportGoodreadsCsv).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN before there is a family', async () => {
    expect(code(await run(exportCsv))).toBe('FORBIDDEN');
    expect(exportGoodreadsCsv).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for a profile outside the family', async () => {
    exportGoodreadsCsv.mockResolvedValue(undefined);
    expect(code(await run(exportCsv, { familyId: 'family-1', isParent: true }))).toBe('NOT_FOUND');
  });

  it('reports a shelf too large to export as LIMIT_REACHED, with core’s message', async () => {
    exportGoodreadsCsv.mockRejectedValue(new ExportTooLargeError('Too many books'));
    const result = await run(exportCsv, { familyId: 'family-1', isParent: true });
    expect(code(result)).toBe('LIMIT_REACHED');
    expect(result.errors?.[0]?.message).toBe('Too many books');
  });
});

const codeOf = (r: { errors?: readonly { extensions?: Record<string, unknown> }[] }) => r.errors?.[0]?.extensions?.code;

describe('book(id)', () => {
  const q = '{ book(id: "b-1") { id title sourceId authors } }';
  const stored = { id: 'b-1', sourceId: null, title: 'T', authors: ['A'], subtitle: null };

  it('returns the library book to a signed-in family member', async () => {
    getBook.mockResolvedValue(stored);
    const result = await run(q, { familyId: 'family-1' });
    expect(result.data).toEqual({ book: { id: 'b-1', title: 'T', sourceId: null, authors: ['A'] } });
    expect(getBook).toHaveBeenCalledWith(db, 'b-1');
  });

  it('is null for an unknown id', async () => {
    getBook.mockResolvedValue(undefined);
    expect((await run(q, { familyId: 'family-1' })).data).toEqual({ book: null });
  });

  it('is FORBIDDEN before there is a family, without touching the database', async () => {
    expect(codeOf(await run(q))).toBe('FORBIDDEN');
    expect(getBook).not.toHaveBeenCalled();
  });
});

describe('removeGoal', () => {
  const remove = (year = 2026) => `mutation { removeGoal(profileId: "p-1", year: ${year}) }`;
  const family = { familyId: 'family-1' };

  it('removes the goal for any family member, in the caller’s family', async () => {
    removeGoal.mockResolvedValue(true);
    expect((await run(remove(), family)).data).toEqual({ removeGoal: true });
    expect(removeGoal).toHaveBeenCalledWith(db, 'family-1', 'p-1', 2026);
  });

  it.each([1999, 2101, 2147483647])(
    'refuses year %i as BAD_USER_INPUT, without touching the database',
    async (year) => {
      expect(codeOf(await run(remove(year), family))).toBe('BAD_USER_INPUT');
      expect(removeGoal).not.toHaveBeenCalled();
    },
  );

  it('is NOT_FOUND when there is no such goal or profile, and FORBIDDEN with no family', async () => {
    removeGoal.mockResolvedValue(false);
    expect(codeOf(await run(remove(), family))).toBe('NOT_FOUND');
    removeGoal.mockClear();
    expect(codeOf(await run(remove()))).toBe('FORBIDDEN');
    expect(removeGoal).not.toHaveBeenCalled();
  });
});

describe('family timezone', () => {
  it('is the family’s own, read for the family in the context and never from an argument', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    getFamilyTimezone.mockResolvedValue('Europe/Paris');
    const result = await run('{ family { timezone } }', { familyId: 'family-1' });
    expect(result).toEqual({ data: { family: { timezone: 'Europe/Paris' } } });
    expect(getFamilyTimezone).toHaveBeenCalledWith(db, 'family-1');
    const withArg = await run('{ family { timezone(id: "other") } }', { familyId: 'family-1' });
    expect(withArg.errors?.[0]?.message).toMatch(/unknown argument/i);
  });

  it('is not readable before there is a family, and the database is not asked', async () => {
    expect(codeOf(await run('{ family { timezone } }'))).toBe('FORBIDDEN');
    expect(getFamilyTimezone).not.toHaveBeenCalled();
  });
});

describe('family today', () => {
  it('is today in the zone of the family from the context', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    getFamilyToday.mockResolvedValue('2027-01-01');
    const result = await run('{ family { today } }', { familyId: 'family-1' });
    expect(result).toEqual({ data: { family: { today: '2027-01-01' } } });
    expect(getFamilyToday).toHaveBeenCalledWith(db, 'family-1');
  });

  it('is forbidden without a family', async () => {
    expect(codeOf(await run('{ family { today } }'))).toBe('FORBIDDEN');
    expect(getFamilyToday).not.toHaveBeenCalled();
  });
});

describe('setTimezone', () => {
  const set = (zone: string) => `mutation { setTimezone(timezone: "${zone}") { id timezone } }`;

  it('sets the zone for an unlocked parent, in the caller’s family, and returns the family', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    getFamilyTimezone.mockResolvedValue('Asia/Tokyo');
    const result = await run(set('Asia/Tokyo'), { familyId: 'family-1', isParent: true });
    expect(result.data).toEqual({ setTimezone: { id: 'family-1', timezone: 'Asia/Tokyo' } });
    expect(setFamilyTimezone).toHaveBeenCalledWith(db, 'family-1', 'Asia/Tokyo');
  });

  it('is FORBIDDEN for a family member who has not unlocked, and before there is a family, without touching the database', async () => {
    expect(codeOf(await run(set('Asia/Tokyo'), { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(codeOf(await run(set('Asia/Tokyo')))).toBe('FORBIDDEN');
    expect(setFamilyTimezone).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND when the family is missing', async () => {
    getFamily.mockResolvedValue(undefined);
    const result = await run(set('Asia/Tokyo'), { familyId: 'family-1', isParent: true });
    expect(codeOf(result)).toBe('NOT_FOUND');
  });

  it('is BAD_USER_INPUT for a zone that is not recognised', async () => {
    setFamilyTimezone.mockRejectedValue(new InvalidTimezoneError());
    const result = await run(set('Mars/Phobos'), { familyId: 'family-1', isParent: true });
    expect(codeOf(result)).toBe('BAD_USER_INPUT');
    expect(result.errors?.[0]?.message).toBe('Time zone not recognized');
    expect(getFamily).not.toHaveBeenCalled();
  });

  it('lets any other failure through as a server error, not as bad input', async () => {
    setFamilyTimezone.mockRejectedValue(new Error('connection lost'));
    const result = await run(set('Asia/Tokyo'), { familyId: 'family-1', isParent: true });
    expect(codeOf(result)).not.toBe('BAD_USER_INPUT');
    expect(result.errors).toHaveLength(1);
  });
});

describe('requestToJoin', () => {
  const ask = (email = 'parent@example.test') => `mutation { requestToJoin(parentEmail: "${email}") }`;

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const skipTheWait = async <T>(answer: Promise<T>) => {
    await vi.runAllTimersAsync();
    return answer;
  };

  it('records the request for the verified caller, naming the parent’s email', async () => {
    requestToJoin.mockResolvedValue(undefined);
    const result = await skipTheWait(run(ask(), { cognitoSub: 'sub-from-token' }));
    expect(result).toEqual({ data: { requestToJoin: true } });
    expect(requestToJoin).toHaveBeenCalledWith(db, {
      cognitoSub: 'sub-from-token',
      email: 'caller@example.test',
      parentEmail: 'parent@example.test',
    });
  });

  it('trims the parent’s email', async () => {
    requestToJoin.mockResolvedValue(undefined);
    await skipTheWait(run(ask('  parent@example.test  ')));
    expect(requestToJoin).toHaveBeenCalledWith(db, expect.objectContaining({ parentEmail: 'parent@example.test' }));
  });

  // The requester's email is not an argument, so a caller cannot ask as someone else.
  it('takes no email for the requester from the client', async () => {
    const result = await run('mutation { requestToJoin(parentEmail: "p@example.test", email: "x@example.test") }');
    expect(result.errors?.[0]?.message).toMatch(/Unknown argument/);
    expect(requestToJoin).not.toHaveBeenCalled();
  });

  it('reports the daily limit as LIMIT_REACHED, with core’s message', async () => {
    requestToJoin.mockRejectedValue(new TooManyJoinRequestsError());
    const result = await skipTheWait(run(ask()));
    expect(codeOf(result)).toBe('LIMIT_REACHED');
    expect(result.errors?.[0]?.message).toBe(new TooManyJoinRequestsError().message);
  });

  it('answers true whether or not core found a family, so nobody can probe for emails', async () => {
    requestToJoin.mockResolvedValue(undefined);
    const real = await skipTheWait(run(ask('real@example.test')));
    const fake = await skipTheWait(run(ask('nobody@example.test')));
    expect(real).toEqual(fake);
  });

  it.each([
    '',
    '   ',
    'no-at-sign',
    'a@b',
    'two@@example.test',
    'sp ace@example.test',
    `${'x'.repeat(250)}@example.test`,
  ])('rejects the email %j with BAD_USER_INPUT before touching the database', async (email) => {
    expect(codeOf(await run(ask(email)))).toBe('BAD_USER_INPUT');
    expect(requestToJoin).not.toHaveBeenCalled();
  });

  it('is BAD_USER_INPUT when the caller has no verified email of their own', async () => {
    const result = await skipTheWait(run(ask(), { verifiedEmail: async () => null }));
    expect(codeOf(result)).toBe('BAD_USER_INPUT');
    expect(requestToJoin).not.toHaveBeenCalled();
  });

  it('is FORBIDDEN for someone who already has a family', async () => {
    expect(codeOf(await run(ask(), { familyId: 'family-1' }))).toBe('FORBIDDEN');
    expect(requestToJoin).not.toHaveBeenCalled();
  });
});

describe('join requests, as a parent sees them', () => {
  const member = { familyId: 'family-1', isParent: true };
  const request = {
    id: 'r-1',
    email: 'new@example.test',
    requestedAt: new Date('2026-11-11T12:00:00Z'),
    expiresAt: new Date('2026-11-18T12:00:00Z'),
  };

  it('lists the family’s open requests for an unlocked parent', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    listJoinRequests.mockResolvedValue([request]);
    const result = await run('{ family { joinRequests { id email requestedAt expiresAt } } }', member);
    expect(result.data).toEqual({
      family: {
        joinRequests: [
          {
            id: 'r-1',
            email: 'new@example.test',
            requestedAt: '2026-11-11T12:00:00.000Z',
            expiresAt: '2026-11-18T12:00:00.000Z',
          },
        ],
      },
    });
    expect(listJoinRequests).toHaveBeenCalledWith(db, 'family-1');
  });

  it('tells a family member who has not unlocked how many are open, in their own family', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    countJoinRequests.mockResolvedValue(3);
    const result = await run('{ family { joinRequestCount } }', { familyId: 'family-1', isParent: false });
    expect(result.data).toEqual({ family: { joinRequestCount: 3 } });
    expect(countJoinRequests).toHaveBeenCalledWith(db, 'family-1');
  });

  it('gives no number to someone with no family', async () => {
    expect(codeOf(await run('{ family { joinRequestCount } }'))).toBe('FORBIDDEN');
    expect(countJoinRequests).not.toHaveBeenCalled();
  });

  it('keeps them from a family member who has not unlocked with the PIN', async () => {
    getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' });
    const result = await run('{ family { id joinRequests { id } } }', { familyId: 'family-1', isParent: false });
    expect(codeOf(result)).toBe('FORBIDDEN');
    expect(listJoinRequests).not.toHaveBeenCalled();
  });

  it.each([
    ['approve', 'approveJoinRequest', approveJoinRequest],
    ['deny', 'denyJoinRequest', denyJoinRequest],
  ])('lets an unlocked parent %s a request, in the caller’s family only', async (_label, field, mock) => {
    mock.mockResolvedValue(true);
    expect((await run(`mutation { ${field}(requestId: "r-1") }`, member)).data).toEqual({ [field]: true });
    expect(mock).toHaveBeenCalledWith(db, 'family-1', 'r-1');
  });

  it.each([
    ['approve', 'approveJoinRequest', approveJoinRequest],
    ['deny', 'denyJoinRequest', denyJoinRequest],
  ])('will not %s without the PIN unlock, or before there is a family', async (_label, field, mock) => {
    const mutation = `mutation { ${field}(requestId: "r-1") }`;
    expect(codeOf(await run(mutation, { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(codeOf(await run(mutation))).toBe('FORBIDDEN');
    expect(mock).not.toHaveBeenCalled();
  });

  it.each([
    ['approve', 'approveJoinRequest', approveJoinRequest],
    ['deny', 'denyJoinRequest', denyJoinRequest],
  ])('is NOT_FOUND when there is nothing to %s', async (_label, field, mock) => {
    mock.mockResolvedValue(false);
    expect(codeOf(await run(`mutation { ${field}(requestId: "r-1") }`, member))).toBe('NOT_FOUND');
  });
});

describe('deleteProfile', () => {
  const del = 'mutation { deleteProfile(profileId: "p-1") }';

  it('deletes the profile for an unlocked parent, in the caller’s family', async () => {
    deleteProfile.mockResolvedValue(true);
    expect((await run(del, { familyId: 'family-1', isParent: true })).data).toEqual({ deleteProfile: true });
    expect(deleteProfile).toHaveBeenCalledWith(db, 'family-1', 'p-1');
  });

  it('is FORBIDDEN for a family member who has not unlocked, and before there is a family, without touching the database', async () => {
    expect(codeOf(await run(del, { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(codeOf(await run(del))).toBe('FORBIDDEN');
    expect(deleteProfile).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for a profile outside the family', async () => {
    deleteProfile.mockResolvedValue(false);
    expect(codeOf(await run(del, { familyId: 'family-1', isParent: true }))).toBe('NOT_FOUND');
  });

  it('is BAD_USER_INPUT for the family’s last profile', async () => {
    deleteProfile.mockRejectedValue(new LastProfileError());
    const result = await run(del, { familyId: 'family-1', isParent: true });
    expect(codeOf(result)).toBe('BAD_USER_INPUT');
    expect(result.errors?.[0]?.message).toBe('A family needs at least one profile');
  });
});

describe('family.adults', () => {
  const adults = '{ family { adults { id email isYou } } }';
  const parent = { familyId: 'family-1', isParent: true };

  beforeEach(() => getFamily.mockResolvedValue({ id: 'family-1', name: 'Giannell' }));

  it('lists the accounts of the caller’s family for an unlocked parent, saying which is theirs', async () => {
    listAccounts.mockResolvedValue([
      { id: 'a-1', email: 'me@example.test', isCaller: true },
      { id: 'a-2', email: null, isCaller: false },
    ]);

    const result = await run(adults, parent);

    expect(result.data).toEqual({
      family: {
        adults: [
          { id: 'a-1', email: 'me@example.test', isYou: true },
          { id: 'a-2', email: null, isYou: false },
        ],
      },
    });
    expect(listAccounts).toHaveBeenCalledWith(db, 'family-1', 'sub-123');
  });

  it('is FORBIDDEN without the PIN, without touching the database', async () => {
    expect(codeOf(await run(adults, { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(listAccounts).not.toHaveBeenCalled();
  });
});

describe('removeAdult', () => {
  const remove = 'mutation { removeAdult(accountId: "a-2") }';
  const parent = { familyId: 'family-1', isParent: true };

  it('removes an account from the caller’s family, naming the caller by their token', async () => {
    removeAccount.mockResolvedValue(true);

    expect((await run(remove, parent)).data).toEqual({ removeAdult: true });
    expect(removeAccount).toHaveBeenCalledWith(db, 'family-1', 'sub-123', 'a-2');
  });

  it('is FORBIDDEN without the PIN, and before there is a family, without touching the database', async () => {
    expect(codeOf(await run(remove, { familyId: 'family-1', isParent: false }))).toBe('FORBIDDEN');
    expect(codeOf(await run(remove))).toBe('FORBIDDEN');
    expect(removeAccount).not.toHaveBeenCalled();
  });

  it('is NOT_FOUND for an account outside the family', async () => {
    removeAccount.mockResolvedValue(false);
    expect(codeOf(await run(remove, parent))).toBe('NOT_FOUND');
  });

  it('is BAD_USER_INPUT for the caller’s own account', async () => {
    removeAccount.mockRejectedValue(new RemoveSelfError());

    const result = await run(remove, parent);

    expect(codeOf(result)).toBe('BAD_USER_INPUT');
    expect(result.errors?.[0]?.message).toBe('You can’t remove your own access');
  });

  it('is FORBIDDEN for a caller who was removed while asking', async () => {
    removeAccount.mockRejectedValue(new NotInFamilyError());
    expect(codeOf(await run(remove, parent))).toBe('FORBIDDEN');
  });
});

describe('a start or finish date', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const after = 'after: { shelf: TO_READ, reads: [] }';
  const undo = (before: string) => `undoMove(shelfEntryId: "${id}", before: ${before}, ${after}) { id }`;
  const add = `addToShelf(profileId: "p-1", bookId: "b-1", shelf: READ`;
  const fields: [string, (date: string) => string][] = [
    ['addToShelf dateRead', (date) => `${add}, dateRead: "${date}") { id }`],
    ['addToShelf seenRead start', (date) => `${add}, seenRead: { id: "r-1", dateStarted: "${date}" }) { id }`],
    ['addToShelf seenRead finish', (date) => `${add}, seenRead: { id: "r-1", dateRead: "${date}" }) { id }`],
    ['setDateRead', (date) => `setDateRead(shelfEntryId: "e-1", dateRead: "${date}") { id }`],
    ['finishBook', (date) => `finishBook(shelfEntryId: "e-1", dateRead: "${date}") { id }`],
    ['setReadingDates start', (date) => `setReadingDates(shelfEntryId: "e-1", dateStarted: "${date}") { id }`],
    ['setReadingDates finish', (date) => `setReadingDates(shelfEntryId: "e-1", dateRead: "${date}") { id }`],
    ['addRead start', (date) => `addRead(shelfEntryId: "e-1", dateStarted: "${date}") { id }`],
    ['addRead finish', (date) => `addRead(shelfEntryId: "e-1", dateRead: "${date}") { id }`],
    ['setReadDates start', (date) => `setReadDates(readId: "r-1", dateStarted: "${date}") { id }`],
    ['setReadDates finish', (date) => `setReadDates(readId: "r-1", dateRead: "${date}") { id }`],
    ['removeRead seenDates start', (date) => `removeRead(readId: "r-1", seenDates: { dateStarted: "${date}" }) { id }`],
    ['removeRead seenDates finish', (date) => `removeRead(readId: "r-1", seenDates: { dateRead: "${date}" }) { id }`],
    ['undoMove start', (date) => undo(`{ shelf: READ, dateStarted: "${date}", reads: [] }`)],
    ['undoMove finish', (date) => undo(`{ shelf: READ, dateRead: "${date}", reads: [] }`)],
    ['undoMove read start', (date) => undo(`{ shelf: READ, reads: [{ id: "${id}", dateStarted: "${date}" }] }`)],
    ['undoMove read finish', (date) => undo(`{ shelf: READ, reads: [{ id: "${id}", dateRead: "${date}" }] }`)],
  ];
  const writers = [addToShelf, setDateRead, finishEntry, setReadingDates, addRead, updateRead, removeRead, undoMove];
  const send = (call: string) => run(`mutation { ${call} }`, { familyId: 'family-1' });

  beforeEach(() => {
    for (const write of writers) write.mockResolvedValue({ id: 'e-1' });
  });

  it.each(fields)('%s takes a year, a month and a day as they are', async (_name, call) => {
    for (const date of ['1998', '1998-06', '1998-06-14']) {
      for (const write of writers) write.mockClear();

      expect((await send(call(date))).errors).toBeUndefined();
      expect(JSON.stringify(writers.flatMap((write) => write.mock.calls))).toContain(`"${date}"`);
    }
  });

  it.each(fields)('%s refuses anything else, naming the forms', async (_name, call) => {
    for (const date of ['98', '0998', '0998-06', '1998-13', '1998-00', '1998-6', '1998-06-31', 'June 1998', '1998-']) {
      expect((await send(call(date))).errors?.[0]).toMatchObject({
        message: 'Date must look like 2026, 2026-11 or 2026-11-08',
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }
    for (const write of writers) expect(write).not.toHaveBeenCalled();
  });
});
