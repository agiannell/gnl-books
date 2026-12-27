export type InTurn = <Answer>(task: () => Promise<Answer>) => Promise<Answer>;

export const atOnce: InTurn = (task) => task();

export function createTurns(): InTurn {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const answer = last.then(task);
    last = answer.catch(() => undefined);
    return answer;
  };
}
