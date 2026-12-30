import {
  AlreadyBootstrappedError,
  bootstrapFamily,
  createProfile,
  deleteProfile,
  countJoinRequests,
  getFamily,
  getFamilyTimezone,
  getFamilyToday,
  InvalidTimezoneError,
  listJoinRequests,
  TooManyFamiliesError,
  setFamilyTimezone,
  getProfile,
  editProfile,
  LastProfileError,
  listProfiles,
  listAccounts,
  removeAccount,
  RemoveSelfError,
  NotInFamilyError,
  type FamilyAccount,
  renameProfile,
  updateProfileLook,
  listCurrentReads,
  TooManyProfilesError,
  type CurrentRead,
  type Family,
  type Profile,
} from '@gnl-books/core';
import { GraphQLError } from 'graphql';
import { loadEntry, loadGoal, loadShelf } from '../batches';
import { BookRef } from './books';
import { builder } from './builder';
import { badInput, profileNotFound } from './errors';
import { ReadingGoalRef } from './goals';
import { JoinRequestRef } from './joining';
import { ShelfEntryRef } from './shelf';
import { ShelfEnum } from './shelfInputs';
import { optionalColor, optionalEmoji, requireGoalYear, requireName, requirePin } from './validation';

const AccountRef = builder.objectRef<{ cognitoSub: string; familyId: string | null }>('Account');
AccountRef.implement({
  fields: (t) => ({
    // Null means the caller signed in but has not created a family yet.
    familyId: t.exposeID('familyId', { nullable: true }),
  }),
});

const ProfileRef = builder.objectRef<Profile>('Profile');
ProfileRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    emoji: t.string({ nullable: true, resolve: (profile) => profile.emoji }),
    color: t.string({ nullable: true, resolve: (profile) => profile.color }),
    isParent: t.exposeBoolean('isParent'),
    // The reading goal for a year (default: this year in the family's zone), or null if none is set.
    goal: t.field({
      type: ReadingGoalRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { year: t.arg.int({ required: false }) },
      resolve: (profile, args, ctx) => {
        if (args.year != null) requireGoalYear(args.year);
        return loadGoal(ctx, args.year ?? undefined, profile.id);
      },
    }),
    // Scoped to the caller's family, so a profile object can never be used to read another family's shelf.
    shelf: t.field({
      type: [ShelfEntryRef],
      authScopes: { inFamily: true },
      args: { shelf: t.arg({ type: ShelfEnum, required: false }) },
      resolve: (profile, args, ctx) => loadShelf(ctx, args.shelf ?? undefined, profile.id),
    }),
    entry: t.field({
      type: ShelfEntryRef,
      nullable: true,
      authScopes: { inFamily: true },
      args: { bookId: t.arg.id() },
      resolve: (profile, args, ctx) => loadEntry(ctx, String(args.bookId), profile.id),
    }),
  }),
});

const AdultRef = builder.objectRef<FamilyAccount>('Adult');
AdultRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    email: t.string({ nullable: true, resolve: (account) => account.email }),
    isYou: t.boolean({ resolve: (account) => account.isCaller }),
  }),
});

// Not a ShelfEntry: the rest of the family must not see a reader's rating, review, page or dates.
const CurrentReadRef = builder.objectRef<CurrentRead>('CurrentRead');
CurrentReadRef.implement({
  fields: (t) => ({
    profileId: t.exposeID('profileId'),
    book: t.field({ type: BookRef, resolve: (read) => read.book }),
  }),
});

const FamilyRef = builder.objectRef<Family>('Family');
FamilyRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    // Open requests to join the caller's own family, oldest first. Parent-only: approving one
    // gives a stranger the kids' reading data, so it is behind the PIN like other sensitive actions.
    joinRequests: t.field({
      type: [JoinRequestRef],
      authScopes: { isParent: true },
      resolve: (_family, _args, ctx) => listJoinRequests(ctx.db, ctx.familyId!),
    }),
    // Not behind the PIN, because "Who's reading?" shows it.
    joinRequestCount: t.int({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => countJoinRequests(ctx.db, ctx.familyId!),
    }),
    // The zone its dates are kept in (an IANA name). Like `profiles`, always the caller's own family.
    timezone: t.string({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => getFamilyTimezone(ctx.db, ctx.familyId!),
    }),
    today: t.string({
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => getFamilyToday(ctx.db, ctx.familyId!),
    }),
    // The caller's own family, from the context, whatever family object this hangs off.
    profiles: t.field({
      type: [ProfileRef],
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => listProfiles(ctx.db, ctx.familyId!),
    }),
    currentReads: t.field({
      type: [CurrentReadRef],
      authScopes: { inFamily: true },
      resolve: (_family, _args, ctx) => listCurrentReads(ctx.db, ctx.familyId!),
    }),
    adults: t.field({
      type: [AdultRef],
      authScopes: { isParent: true },
      resolve: (_family, _args, ctx) => listAccounts(ctx.db, ctx.familyId!, ctx.cognitoSub),
    }),
  }),
});

builder.queryFields((t) => ({
  me: t.field({
    type: AccountRef,
    resolve: (_root, _args, ctx) => ({ cognitoSub: ctx.cognitoSub, familyId: ctx.familyId }),
  }),
  // Null for an id that is not one of this family's profiles, including a
  // malformed id or another family's: the caller learns nothing about those.
  profile: t.field({
    type: ProfileRef,
    nullable: true,
    authScopes: { inFamily: true },
    args: { id: t.arg.id() },
    resolve: async (_root, args, ctx) => (await getProfile(ctx.db, ctx.familyId!, String(args.id))) ?? null,
  }),

  family: t.field({
    type: FamilyRef,
    authScopes: { inFamily: true },
    // The id comes from the context, never from an argument.
    resolve: async (_root, _args, ctx) => {
      const family = await getFamily(ctx.db, ctx.familyId!);
      if (!family) throw new GraphQLError('Family not found', { extensions: { code: 'NOT_FOUND' } });
      return family;
    },
  }),
}));

const CreateProfileInput = builder.inputType('CreateProfileInput', {
  fields: (t) => ({
    name: t.string(),
    emoji: t.string({ required: false }),
    color: t.string({ required: false }),
    isParent: t.boolean({ required: false }),
  }),
});

builder.mutationFields((t) => ({
  // Adds a reader to the family. Parent-only: a kid in a signed-in browser must
  // not be able to add or impersonate profiles.
  createProfile: t.field({
    type: ProfileRef,
    authScopes: { isParent: true },
    args: { input: t.arg({ type: CreateProfileInput }) },
    resolve: async (_root, { input }, ctx) => {
      const name = requireName(input.name, 'Name');
      const emoji = optionalEmoji(input.emoji);
      const color = optionalColor(input.color);
      try {
        return await createProfile(ctx.db, ctx.familyId!, { name, emoji, color, isParent: input.isParent ?? false });
      } catch (error) {
        if (error instanceof TooManyProfilesError) {
          throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
        }
        throw error;
      }
    },
  }),

  // No PIN, because it is only decoration.
  updateProfileLook: t.field({
    type: ProfileRef,
    authScopes: { inFamily: true },
    args: {
      profileId: t.arg.id(),
      emoji: t.arg.string({ required: false }),
      color: t.arg.string({ required: false }),
    },
    resolve: async (_root, args, ctx) => {
      const look = { emoji: optionalEmoji(args.emoji) ?? null, color: optionalColor(args.color) ?? null };
      const profile = await updateProfileLook(ctx.db, ctx.familyId!, String(args.profileId), look);
      if (!profile) throw profileNotFound();
      return profile;
    },
  }),

  editProfile: t.field({
    type: ProfileRef,
    authScopes: { isParent: true },
    args: { profileId: t.arg.id(), name: t.arg.string(), isParent: t.arg.boolean() },
    resolve: async (_root, args, ctx) => {
      const name = requireName(args.name, 'Name');
      const profile = await editProfile(ctx.db, ctx.familyId!, String(args.profileId), {
        name,
        isParent: args.isParent,
      });
      if (!profile) throw profileNotFound();
      return profile;
    },
  }),

  // Kept for one release, for pages opened before editProfile.
  renameProfile: t.field({
    type: ProfileRef,
    authScopes: { isParent: true },
    args: { profileId: t.arg.id(), name: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      const name = requireName(args.name, 'Name');
      const profile = await renameProfile(ctx.db, ctx.familyId!, String(args.profileId), name);
      if (!profile) throw profileNotFound();
      return profile;
    },
  }),

  // The zone later dates are stamped in (a finish date, "today", a goal's year). Dates already
  // written are not changed. Parent-only: it decides what day a kid's finish lands on.
  setTimezone: t.field({
    type: FamilyRef,
    authScopes: { isParent: true },
    args: { timezone: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      try {
        await setFamilyTimezone(ctx.db, ctx.familyId!, args.timezone);
      } catch (error) {
        if (error instanceof InvalidTimezoneError) throw badInput(error.message);
        throw error;
      }
      const family = await getFamily(ctx.db, ctx.familyId!);
      if (!family) throw new GraphQLError('Family not found', { extensions: { code: 'NOT_FOUND' } });
      return family;
    },
  }),

  // Deletes a profile with its shelf, progress logs and goals. Parent-only. The
  // family's last profile cannot be deleted.
  deleteProfile: t.boolean({
    authScopes: { isParent: true },
    args: { profileId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      try {
        if (await deleteProfile(ctx.db, ctx.familyId!, String(args.profileId))) return true;
      } catch (error) {
        if (error instanceof LastProfileError) throw badInput(error.message);
        throw error;
      }
      throw profileNotFound();
    },
  }),

  removeAdult: t.boolean({
    authScopes: { isParent: true },
    args: { accountId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      try {
        if (await removeAccount(ctx.db, ctx.familyId!, ctx.cognitoSub, String(args.accountId))) return true;
      } catch (error) {
        if (error instanceof RemoveSelfError) throw badInput(error.message);
        if (error instanceof NotInFamilyError) {
          throw new GraphQLError('Not authorized', { extensions: { code: 'FORBIDDEN' } });
        }
        throw error;
      }
      throw new GraphQLError('Account not found', { extensions: { code: 'NOT_FOUND' } });
    },
  }),

  // First-run bootstrap. Only a signed-in user with no family can call it, and
  // the account it links is the caller's own, taken from the verified token.
  createFamily: t.field({
    type: FamilyRef,
    authScopes: { noFamily: true },
    args: {
      familyName: t.arg.string(),
      parentName: t.arg.string(),
      pin: t.arg.string(),
    },
    resolve: async (_root, args, ctx) => {
      const familyName = requireName(args.familyName, 'Family name');
      const parentName = requireName(args.parentName, 'Your name');
      requirePin(args.pin);
      try {
        return await bootstrapFamily(ctx.db, {
          cognitoSub: ctx.cognitoSub,
          // So a later user can name this parent to ask to join.
          email: await ctx.verifiedEmail(),
          familyName,
          parentName,
          pin: args.pin,
        });
      } catch (error) {
        if (error instanceof AlreadyBootstrappedError) {
          throw new GraphQLError('You already have a family', { extensions: { code: 'CONFLICT' } });
        }
        if (error instanceof TooManyFamiliesError) {
          throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
        }
        throw error;
      }
    },
  }),
}));
