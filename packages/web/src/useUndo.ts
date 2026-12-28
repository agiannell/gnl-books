import { useApolloClient } from '@apollo/client/react';
import { useState } from 'react';
import { useLatestChange } from './changes.ts';
import { isConflict } from './errors.ts';
import type { MoveMade } from './moveMade.ts';
import { UNDO_MOVE, type ShelfName } from './queries.ts';
import { SHELF_NAMES } from './shelfMoves.ts';
import { dropCachedGoals, type useEdit } from './useEdit.ts';

export const undoneMessage = (shelf: ShelfName) => `Move undone. Back on ${SHELF_NAMES[shelf]}`;

/** The offer to undo the last move made here. `run` is the page's, so that an undo waits its turn. */
export function useUndo(profileId: string, run: ReturnType<typeof useEdit>['run']) {
  const client = useApolloClient();
  const latest = useLatestChange();
  const [offer, setOffer] = useState<{ made: MoveMade; change: number; withdrawn: boolean } | null>(null);
  const [status, setStatus] = useState<'offered' | 'undoing' | 'undone'>('offered');
  const [problem, setProblem] = useState<{ message: string; change: number } | null>(null);

  function replaceOffer(next: typeof offer) {
    setOffer(next);
    setStatus('offered');
    setProblem(null);
  }

  async function undo(): Promise<boolean> {
    if (!offer || status !== 'offered') return false;
    setStatus('undoing');
    setProblem(null);
    let attempted = offer.change;
    let conflicted = false;
    const worked = await run(
      async (change) => {
        attempted = change;
        const { entryId, before, after } = offer.made;
        const variables = { shelfEntryId: entryId, before, after };
        try {
          await client.mutate({ mutation: UNDO_MOVE, variables, update: dropCachedGoals(profileId) });
        } catch (error) {
          conflicted = isConflict(error);
          throw error;
        }
      },
      (message) => setProblem({ message, change: attempted }),
    );
    setStatus(worked ? 'undone' : 'offered');
    // Trying again could work after a dropped connection, but never after a conflict.
    if (!worked) setOffer({ made: offer.made, change: attempted, withdrawn: conflicted });
    return worked;
  }

  return {
    offered: offer !== null,
    available:
      offer !== null && !offer.withdrawn && status !== 'undone' && (status === 'undoing' || offer.change === latest),
    undoing: status === 'undoing',
    /** The shelf the book went back to, once it has. */
    undone: status === 'undone' ? offer!.made.before.shelf : null,
    problem: problem && problem.change === latest ? problem.message : null,
    offerUndo: (made: MoveMade | null, change: number) => replaceOffer(made && { made, change, withdrawn: false }),
    forget: () => replaceOffer(null),
    undo,
  };
}

export type Undo = ReturnType<typeof useUndo>;
