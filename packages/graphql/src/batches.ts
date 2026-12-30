import {
  getGoals,
  listEntriesOfBook,
  listShelves,
  type ReadingGoal,
  type Shelf,
  type ShelfEntry,
} from '@gnl-books/core';
import DataLoader from 'dataloader';
import type { Context } from './context';

function batchedByProfile<Argument, Answer>(
  loadAll: (ctx: Context, argument: Argument, profileIds: readonly string[]) => Promise<Answer[]>,
) {
  const requests = new WeakMap<Context, Map<Argument, DataLoader<string, Answer>>>();
  return (ctx: Context, argument: Argument, profileId: string): Promise<Answer> => {
    const loaders = requests.get(ctx) ?? new Map<Argument, DataLoader<string, Answer>>();
    requests.set(ctx, loaders);
    // No cache: a field after a later mutation in the same request must not get an earlier answer.
    const loader =
      loaders.get(argument) ??
      new DataLoader<string, Answer>((profileIds) => loadAll(ctx, argument, profileIds), { cache: false });
    loaders.set(argument, loader);
    return loader.load(profileId);
  };
}

export const loadGoal = batchedByProfile(
  async (ctx, year: number | undefined, profileIds): Promise<(ReadingGoal | null)[]> => {
    const goals = await getGoals(ctx.db, ctx.familyId!, profileIds, year);
    return profileIds.map((profileId) => goals.find((goal) => goal.profileId === profileId) ?? null);
  },
);

export const loadEntry = batchedByProfile(async (ctx, bookId: string, profileIds): Promise<(ShelfEntry | null)[]> => {
  const entries = await listEntriesOfBook(ctx.db, ctx.familyId!, profileIds, bookId);
  return profileIds.map((profileId) => entries.find((entry) => entry.profileId === profileId) ?? null);
});

export const loadShelf = batchedByProfile(
  async (ctx, shelf: Shelf | undefined, profileIds): Promise<ShelfEntry[][]> => {
    const entries = await listShelves(ctx.db, ctx.familyId!, profileIds, shelf);
    return profileIds.map((profileId) => entries.filter((entry) => entry.profileId === profileId));
  },
);
