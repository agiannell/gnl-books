import { useApolloClient } from '@apollo/client/react';
import { useState } from 'react';
import { type GoalStep, goalStep, isJustFinished } from './celebration.ts';
import { FINISH_DAY, FINISH_GOAL, type FinishDayData, type FinishGoalData, type ShelfName } from './queries.ts';

export interface SavedEntry {
  id: string;
  shelf: ShelfName;
  dateRead: string | null;
  rating: number | null;
}

export interface Celebration {
  entryId: string;
  color: string | null;
  offerStars: boolean;
  goal: GoalStep | null;
}

export function useCelebration(profileId: string) {
  const client = useApolloClient();
  const [celebration, setCelebration] = useState<Celebration | null>(null);

  // Both reads answer null on failure: a card missing something must never stop or fail the save.
  const readDay = () =>
    client
      .query<FinishDayData>({ query: FINISH_DAY, variables: { profileId }, fetchPolicy: 'no-cache' })
      .then(({ data }) => data ?? null)
      .catch(() => null);
  const readGoal = () =>
    client
      .query<FinishGoalData>({ query: FINISH_GOAL, variables: { profileId }, fetchPolicy: 'no-cache' })
      .then(({ data }) => data?.profile?.goal ?? null)
      .catch(() => null);

  async function celebrate(
    press: { shelf: ShelfName; dateUnknown?: boolean | undefined },
    save: () => Promise<SavedEntry>,
  ): Promise<boolean> {
    setCelebration(null);
    if (press.shelf !== 'READ' || press.dateUnknown) {
      await save();
      return false;
    }

    const [dayBefore, goalBefore] = await Promise.all([readDay(), readGoal()]);
    const saved = await save();
    const day = dayBefore ?? (await readDay());
    if (!day || !isJustFinished(saved, day.family.today)) return false;

    setCelebration({ entryId: saved.id, color: day.profile?.color ?? null, offerStars: saved.rating === null, goal: null });
    if (goalBefore) {
      void readGoal().then((goalAfter) =>
        setCelebration((shown) =>
          shown?.entryId === saved.id ? { ...shown, goal: goalStep(goalBefore, goalAfter) } : shown,
        ),
      );
    }
    return true;
  }

  return { celebration, celebrate, closeCelebration: () => setCelebration(null) };
}
