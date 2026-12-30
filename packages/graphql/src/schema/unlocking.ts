import { attemptParentUnlock } from '@gnl-books/core';
import { GraphQLError } from 'graphql';
import { builder, EXPENSIVE } from './builder';
import { requirePin } from './validation';

const ParentUnlockRef = builder.objectRef<{ token: string; expiresAt: Date }>('ParentUnlock');
ParentUnlockRef.implement({
  fields: (t) => ({
    // Send this back in the X-Parent-Token header on parent-only calls. It is
    // meant to be held in memory, not stored.
    token: t.exposeString('token'),
    expiresAt: t.string({ resolve: (unlock) => unlock.expiresAt.toISOString() }),
  }),
});

builder.mutationFields((t) => ({
  // Checks the family's parent PIN, with a lockout, and returns a short-lived
  // token that makes later requests parents (see parentToken.ts).
  unlockParent: t.field({
    type: ParentUnlockRef,
    authScopes: { inFamily: true },
    complexity: EXPENSIVE,
    args: { pin: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      // A malformed PIN cannot be right, so it is not counted as a guess.
      requirePin(args.pin);
      const familyId = ctx.familyId!;

      const result = await attemptParentUnlock(ctx.db, familyId, args.pin);
      if (result.ok === false && result.reason === 'locked') {
        throw new GraphQLError('Too many wrong PINs. Try again later.', {
          extensions: { code: 'PIN_LOCKED', retryAt: result.until.toISOString() },
        });
      }
      if (result.ok === false) {
        throw new GraphQLError('Incorrect PIN', {
          extensions: { code: 'PIN_INCORRECT', attemptsRemaining: result.attemptsRemaining },
        });
      }
      return ctx.parentTokens.issue({ sub: ctx.cognitoSub, familyId });
    },
  }),

  // Called with each parent action so an active parent stays unlocked. It
  // keeps the original start, so the 15-minute cap still counts from the PIN.
  renewParentUnlock: t.field({
    type: ParentUnlockRef,
    authScopes: { isParent: true },
    resolve: (_root, _args, ctx) =>
      ctx.parentTokens.issue({
        sub: ctx.cognitoSub,
        familyId: ctx.familyId!,
        startedAt: ctx.parentUnlockStartedAt!,
      }),
  }),
}));
