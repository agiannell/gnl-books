export const TODAY = '2026-12-15';

export const finishDay = (color: string | null = null) => ({
  data: {
    family: { __typename: 'Family', id: 'f-1', today: TODAY },
    profile: { __typename: 'Profile', id: 'p-2', color },
  },
});

export const finishGoal = (booksRead: number | null = null, target = 10) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      goal: booksRead === null ? null : { __typename: 'ReadingGoal', year: 2026, target, booksRead },
    },
  },
});

export const nextBooks = (...shelf: unknown[]) => ({ data: { profile: { __typename: 'Profile', id: 'p-2', shelf } } });

export const finishReads = { FinishDay: finishDay(), FinishGoal: finishGoal(), NextBooks: nextBooks() };
