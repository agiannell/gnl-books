import { useApolloClient } from '@apollo/client/react';
import { useRef, useState } from 'react';
import { latestChange, useLatestChange } from './changes.ts';
import { isConflict } from './errors.ts';
import type { MoveMade } from './moveMade.ts';
import { UNDO_MOVE, type ShelfName } from './queries.ts';
import { SHELF_NAMES } from './shelfMoves.ts';
import { dropCachedGoals, type useEdit } from './useEdit.ts';

export const undoneMessage = (shelf: ShelfName) => `Move undone. Back on ${SHELF_NAMES[shelf]}`;

interface Offer {
  made: MoveMade;
  change: number;
  status: 'offered' | 'undoing' | 'undone' | 'withdrawn';
  problem: { message: string; change: number } | null;
}

/** `run` is the page's, so that an undo waits its turn. */
export function useUndo(profileId: string, run: ReturnType<typeof useEdit>['run']) {
  const client = useApolloClient();
  const latest = useLatestChange();
  const [offer, setOffer] = useState<Offer | null>(null);
  // A ref, as an undo already being sent cannot see that the state has changed.
  const standing = useRef<MoveMade | null>(null);

  function replaceOffer(next: Offer | null) {
    standing.current = next?.made ?? null;
    setOffer(next);
  }

  /** Answers null when the offer was replaced or forgotten while this was being sent. */
  async function undo(): Promise<boolean | null> {
    if (offer?.status !== 'offered') return false;
    const { made } = offer;
    setOffer({ ...offer, status: 'undoing', problem: null });
    let attempted = offer.change;
    let conflicted = false;
    let problem = null as Offer['problem'];
    const worked = await run(
      async (change) => {
        attempted = change;
        const { entryId, before, after } = made;
        const variables = { shelfEntryId: entryId, before, after };
        try {
          await client.mutate({ mutation: UNDO_MOVE, variables, update: dropCachedGoals(profileId) });
        } catch (error) {
          conflicted = isConflict(error);
          throw error;
        }
      },
      // Numbered as of the failure, so that a change started while it was being sent does not hide it.
      (message) => (problem = { message, change: latestChange(client) }),
    );
    if (standing.current !== made) return null;
    // Trying again could work after a dropped connection, but never after a conflict.
    const status = worked ? 'undone' : conflicted ? 'withdrawn' : 'offered';
    setOffer({ made, change: attempted, status, problem });
    return worked;
  }

  return {
    offered: offer !== null,
    available: offer?.status === 'undoing' || (offer?.status === 'offered' && offer.change === latest),
    undoing: offer?.status === 'undoing',
    undone: offer?.status === 'undone' ? offer.made.before.shelf : null,
    problem: offer?.problem && offer.problem.change === latest ? offer.problem.message : null,
    offerUndo: (made: MoveMade | null, change: number) =>
      replaceOffer(made && { made, change, status: 'offered', problem: null }),
    forget: () => replaceOffer(null),
    undo,
  };
}

export type Undo = ReturnType<typeof useUndo>;
