import type { ApolloCache } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import { useState } from 'react';
import { describeError, isConflict } from './errors.ts';

// Pages show their saved copy at once, so what was deleted has to be gone before the next refresh answers.
export const dropFromCache = (__typename: string, id: string) => (cache: ApolloCache) => {
  cache.evict({ id: cache.identify({ __typename, id })! });
  cache.gc();
};

// Every year's goal, as a finish date can leave one year for another.
export const dropCachedGoals = (profileId: string) => (cache: ApolloCache) => {
  cache.evict({ id: cache.identify({ __typename: 'Profile', id: profileId })!, fieldName: 'goal' });
};

/**
 * Runs one change at a time and keeps what the reader needs to see: that it is running, or why
 * it failed. `edit` resolves to whether the change worked, so a form can clear itself only on success.
 */
export function useEdit() {
  const client = useApolloClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(
    change: () => Promise<unknown>,
    // For a form that shows its own failure; `error` then stays empty.
    reportFailure: (message: string) => void = setError,
  ): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      await change();
      return true;
    } catch (e) {
      // Reload first, or drawing the newer state would clear the message. A failed reload shows through the query.
      if (isConflict(e)) await client.refetchQueries({ include: 'active' }).catch(() => undefined);
      reportFailure(describeError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const edit = (mutation: Parameters<typeof client.mutate>[0], reportFailure?: (message: string) => void) =>
    run(() => client.mutate(mutation), reportFailure);
  return { edit, run, busy, error };
}

export type Edit = ReturnType<typeof useEdit>['edit'];
