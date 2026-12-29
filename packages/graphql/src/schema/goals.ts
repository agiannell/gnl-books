import { removeGoal, setGoal, type ReadingGoal } from '@gnl-books/core';
import { MAX_GOAL_TARGET } from '@gnl-books/limits';
import { GraphQLError } from 'graphql';
import { builder } from './builder';
import { badInput } from './errors';
import { requireGoalYear } from './validation';

export const ReadingGoalRef = builder.objectRef<ReadingGoal>('ReadingGoal');
ReadingGoalRef.implement({
  fields: (t) => ({
    profileId: t.exposeID('profileId'),
    year: t.exposeInt('year'),
    target: t.exposeInt('target'),
    // Books finished that year, for the goal ring.
    booksRead: t.exposeInt('booksRead'),
  }),
});

builder.mutationFields((t) => ({
  // A target number of books for a year, replacing any earlier one.
  setGoal: t.field({
    type: ReadingGoalRef,
    authScopes: { inFamily: true },
    args: { profileId: t.arg.id(), year: t.arg.int(), target: t.arg.int() },
    resolve: async (_root, args, ctx) => {
      requireGoalYear(args.year);
      if (args.target < 1 || args.target > MAX_GOAL_TARGET) throw badInput(`Target must be 1 to ${MAX_GOAL_TARGET}`);
      const goal = await setGoal(ctx.db, ctx.familyId!, String(args.profileId), args.year, args.target);
      if (!goal) throw new GraphQLError('Profile not found', { extensions: { code: 'NOT_FOUND' } });
      return goal;
    },
  }),

  // Drops the target for a year. Like setGoal, open to any family member.
  removeGoal: t.boolean({
    authScopes: { inFamily: true },
    args: { profileId: t.arg.id(), year: t.arg.int() },
    resolve: async (_root, args, ctx) => {
      requireGoalYear(args.year);
      if (!(await removeGoal(ctx.db, ctx.familyId!, String(args.profileId), args.year))) {
        throw new GraphQLError('Goal not found', { extensions: { code: 'NOT_FOUND' } });
      }
      return true;
    },
  }),
}));
