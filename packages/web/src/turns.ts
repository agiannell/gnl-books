export type InTurn = <Answer>(task: () => Promise<Answer>) => Promise<Answer>;

export const atOnce: InTurn = (task) => task();

function createTurns(): InTurn {
  let last: Promise<unknown> = Promise.resolve();
  return (task) => {
    const answer = last.then(task);
    last = answer.catch(() => undefined);
    return answer;
  };
}

const queues = new WeakMap<object, InTurn>();

// Not owned by a page: what is still waiting when the reader leaves must go before what they press on returning.
export function turnsFor(client: object): InTurn {
  const inTurn = queues.get(client) ?? createTurns();
  queues.set(client, inTurn);
  return inTurn;
}
