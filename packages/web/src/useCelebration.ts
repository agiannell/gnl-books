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
  // The step expected until `goalArrived`, so that the card can keep its place.
  goal: GoalStep | null;
  goalArrived: boolean;
}

const LONGEST_WAIT_MS = 1000;

const giveUpAfter = <Answer>(milliseconds: number, read: Promise<Answer | null>) =>
  Promise.race([read, new Promise<null>((resolve) => setTimeout(resolve, milliseconds, null))]);

export function useCelebration(profileId: string) {
  const client = useApolloClient();
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  // Without this, a read left hanging would be handed out again as the answer to the next one.
  const readOptions = { variables: { profileId }, fetchPolicy: 'no-cache', context: { queryDeduplication: false } } as const;

  // Both reads answer null on failure: a card missing something must never stop or fail the save.
  const readDay = () =>
    client
      .query<FinishDayData>({ query: FINISH_DAY, ...readOptions })
      .then(({ data }) => data ?? null)
      .catch(() => null);
  const readGoal = () =>
    client
      .query<FinishGoalData>({ query: FINISH_GOAL, ...readOptions })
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

    const [dayBefore, goalBefore] = await Promise.all([
      giveUpAfter(LONGEST_WAIT_MS, readDay()),
      giveUpAfter(LONGEST_WAIT_MS, readGoal()),
    ]);
    const saved = await save();
    const day = dayBefore ?? (await giveUpAfter(LONGEST_WAIT_MS, readDay()));
    if (!day || !isJustFinished(saved, day.family.today)) return false;

    const expected = goalBefore && goalStep(goalBefore, { ...goalBefore, booksRead: goalBefore.booksRead + 1 });
    setCelebration({
      entryId: saved.id,
      color: day.profile?.color ?? null,
      offerStars: saved.rating === null,
      goal: expected,
      goalArrived: false,
    });
    if (goalBefore && expected) {
      void readGoal().then((goalAfter) => {
        const step = goalStep(goalBefore, goalAfter);
        // Any other numbers could make a line that does not fit the place kept for it.
        if (step?.to !== expected.to || step.target !== expected.target) return;
        setCelebration((shown) => (shown?.entryId === saved.id ? { ...shown, goal: step, goalArrived: true } : shown));
      });
    }
    return true;
  }

  return { celebration, celebrate, closeCelebration: () => setCelebration(null) };
}
