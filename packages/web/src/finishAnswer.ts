export type FinishChoice = 'just-now' | 'pick-a-date' | 'a-while-ago';

export type FinishAnswer = { choice: 'just-now' | 'a-while-ago' } | { choice: 'pick-a-date'; dateRead: string };

// `addToShelf` dates a book today when told nothing.
export function finishVariables(answer: FinishAnswer): { dateRead?: string; dateUnknown?: boolean } {
  if (answer.choice === 'pick-a-date') return { dateRead: answer.dateRead };
  return answer.choice === 'a-while-ago' ? { dateUnknown: true } : {};
}
