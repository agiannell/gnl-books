import type { ApolloCache, ApolloClient, OperationVariables } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import { useRef, useState } from 'react';
import { mayReread } from './apollo.ts';
import { noteChange } from './changes.ts';
import { describeError, isConflict } from './errors.ts';
import { atOnce, type InTurn } from './turns.ts';

const NO_OUTCOME = { saved: null, problem: null };

// Pages show their saved copy at once, so what was deleted has to be gone before the next refresh answers.
export const dropFromCache = (__typename: string, id: string) => (cache: ApolloCache) => {
  cache.evict({ id: cache.identify({ __typename, id })! });
  cache.gc();
};

// Apollo drops an evicted entry from lists, but a single field left pointing at it counts as missing.
export const clearCachedEntry = (profileId: string, entryId: string) => (cache: ApolloCache) => {
  cache.modify({
    id: cache.identify({ __typename: 'Profile', id: profileId })!,
    fields: { entry: (cached, { readField }) => (readField('id', cached) === entryId ? null : cached) },
  });
};

// Every year's goal, as a finish date can leave one year for another.
export const dropCachedGoals = (profileId: string) => (cache: ApolloCache) => {
  cache.evict({ id: cache.identify({ __typename: 'Profile', id: profileId })!, fieldName: 'goal' });
};

function useAttempt(inTurn: InTurn) {
  const client = useApolloClient();
  return async (
    change: (changeNumber: number) => Promise<unknown>,
    reportFailure: (message: string) => void,
  ): Promise<boolean> => {
    const changeNumber = noteChange(client);
    try {
      await inTurn(() => change(changeNumber));
      return true;
    } catch (e) {
      // Reload first, or drawing the newer state would clear the message. A failed reload shows through the query.
      if (isConflict(e)) {
        await client.refetchQueries({ include: 'active', onQueryUpdated: mayReread }).catch(() => undefined);
      }
      reportFailure(describeError(e));
      return false;
    }
  };
}

/**
 * Runs one change at a time and keeps what the reader needs to see: that it is running, or why
 * it failed. `edit` resolves to whether the change worked, so a form can clear itself only on success.
 */
export function useEdit(inTurn: InTurn = atOnce) {
  const client = useApolloClient();
  const attempt = useAttempt(inTurn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A second press can arrive before `busy` is drawn.
  const running = useRef(false);
  async function run(
    change: (changeNumber: number) => Promise<unknown>,
    // For a form that shows its own failure; `error` then stays empty.
    reportFailure: (message: string) => void = setError,
  ): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      return await attempt(change, reportFailure);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const edit = <Answer, Variables extends OperationVariables>(
    mutation: ApolloClient.MutateOptions<Answer, Variables>,
    reportFailure?: (message: string) => void,
  ) => run(() => client.mutate(mutation), reportFailure);
  return { edit, run, busy, error };
}

export type Edit = ReturnType<typeof useEdit>['edit'];

export function useSave<Value>(inTurn: InTurn = atOnce) {
  const client = useApolloClient();
  const attempt = useAttempt(inTurn);
  const [sending, setSending] = useState<{ value: Value } | null>(null);
  const [outcome, setOutcome] = useState<{ saved: string | null; problem: string | null }>(NO_OUTCOME);
  const presses = useRef(0);
  const refusals = useRef(0);

  async function save<Answer, Variables extends OperationVariables>(
    value: Value,
    confirmation: string,
    mutation: ApolloClient.MutateOptions<Answer, Variables>,
  ) {
    const press = ++presses.current;
    const refusalsBefore = refusals.current;
    setSending({ value });
    setOutcome(NO_OUTCOME);
    let problem: string | null = null;
    const worked = await attempt(
      () => client.mutate(mutation),
      (message) => (problem = message),
    );
    if (press === presses.current) {
      setSending(null);
      if (refusalsBefore === refusals.current) setOutcome({ saved: worked ? confirmation : null, problem });
    }
    return worked;
  }

  const forget = () => setOutcome(NO_OUTCOME);
  const refuse = (problem: string) => {
    refusals.current++;
    setOutcome({ saved: null, problem });
  };
  return { sending, ...outcome, save, forget, refuse };
}
