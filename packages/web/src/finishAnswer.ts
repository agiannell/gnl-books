export type FinishChoice = 'just-now' | 'pick-a-date' | 'a-while-ago';

export type FinishAnswer = { choice: 'just-now' | 'a-while-ago' } | { choice: 'pick-a-date'; dateRead: string };

/** What `addToShelf` is told for an answer; for "just now" it is told nothing, and dates the book today. */
export function finishVariables(answer: FinishAnswer): { dateRead?: string; dateUnknown?: boolean } {
  if (answer.choice === 'pick-a-date') return { dateRead: answer.dateRead };
  return answer.choice === 'a-while-ago' ? { dateUnknown: true } : {};
}
