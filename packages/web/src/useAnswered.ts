import { useState } from 'react';

/** Whether a query has had an answer since the page opened, rather than only a saved copy. */
export function useAnswered(loading: boolean, error: unknown): boolean {
  const [seen, setSeen] = useState({ loading, answered: false });
  // Latched, so that a later reload does not take a button away again.
  if (!seen.answered && loading !== seen.loading) setSeen({ loading, answered: !loading && !error });
  return seen.answered;
}
