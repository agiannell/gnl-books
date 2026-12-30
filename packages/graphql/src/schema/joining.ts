import {
  approveJoinRequest,
  denyJoinRequest,
  findJoinRequestExpiry,
  requestToJoin,
  TooManyJoinRequestsError,
  wasJoinRequestDenied,
  type JoinRequest,
} from '@gnl-books/core';
import { GraphQLError } from 'graphql';
import { builder, EXPENSIVE } from './builder';
import { badInput } from './errors';
import { requireEmail } from './validation';

// Someone with no family who asked to join this one. Only a parent sees these.
export const JoinRequestRef = builder.objectRef<JoinRequest>('JoinRequest');
JoinRequestRef.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    // Their verified email, so the parent knows who is asking.
    email: t.exposeString('email'),
    requestedAt: t.string({ resolve: (request) => request.requestedAt.toISOString() }),
    expiresAt: t.string({ resolve: (request) => request.expiresAt.toISOString() }),
  }),
});

// Asking to join looks the same whatever comes of it, how long it takes included.
const JOIN_ANSWER_MILLISECONDS = 1000;

async function answerNoSoonerThan<T>(milliseconds: number, work: () => Promise<T>): Promise<T> {
  const timeUp = new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
  try {
    return await work();
  } finally {
    await timeUp;
  }
}

builder.queryFields((t) => ({
  // True when the caller asked to join a family and a parent turned them down (for 7 days, until they
  // ask again or set up their own). Only a parent answering changes this: a request to an email that
  // belongs to no family, and one nobody has answered, both stay false, so it cannot be used to find
  // families. Always false once there is a family, without looking. A root field of its own rather
  // than part of `me`, because `me` has no id for the client cache to merge a second query into.
  joinRequestDenied: t.boolean({
    resolve: (_root, _args, ctx) => (ctx.familyId === null ? wasJoinRequestDenied(ctx.db, ctx.cognitoSub) : false),
  }),
  joinRequestExpiresAt: t.string({
    nullable: true,
    resolve: async (_root, _args, ctx) => {
      if (ctx.familyId !== null) return null;
      const expiry = await findJoinRequestExpiry(ctx.db, ctx.cognitoSub);
      return expiry && expiry.toISOString();
    },
  }),
}));

builder.mutationFields((t) => ({
  // Asks to join the family of the adult who signs in with this email, instead of making a new one. It
  // answers the same whether or not that email belongs to a family (so nobody can probe for
  // them); a parent then approves or denies the request in their settings.
  requestToJoin: t.boolean({
    authScopes: { noFamily: true },
    args: { parentEmail: t.arg.string() },
    complexity: EXPENSIVE,
    resolve: async (_root, args, ctx) => {
      const parentEmail = requireEmail(args.parentEmail);
      return answerNoSoonerThan(JOIN_ANSWER_MILLISECONDS, async () => {
        const email = await ctx.verifiedEmail();
        if (!email) throw badInput('Verify your email address before asking to join a family');
        try {
          await requestToJoin(ctx.db, { cognitoSub: ctx.cognitoSub, email, parentEmail });
        } catch (error) {
          if (error instanceof TooManyJoinRequestsError) {
            throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
          }
          throw error;
        }
        return true;
      });
    },
  }),

  // Lets a person who asked to join into the family. Parent-only, so it needs the PIN.
  approveJoinRequest: t.boolean({
    authScopes: { isParent: true },
    args: { requestId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      if (!(await approveJoinRequest(ctx.db, ctx.familyId!, String(args.requestId)))) {
        throw new GraphQLError('Request not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return true;
    },
  }),

  denyJoinRequest: t.boolean({
    authScopes: { isParent: true },
    args: { requestId: t.arg.id() },
    resolve: async (_root, args, ctx) => {
      if (!(await denyJoinRequest(ctx.db, ctx.familyId!, String(args.requestId)))) {
        throw new GraphQLError('Request not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return true;
    },
  }),
}));
