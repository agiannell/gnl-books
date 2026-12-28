import type { ApolloClient } from '@apollo/client';
import { ENTRY_BEFORE_MOVE, type EntryBeforeMoveData, type MoveState } from './queries.ts';
import { giveUpAfter } from './useCelebration.ts';

const LONGEST_WAIT_MS = 3000;

export interface MoveMade {
  entryId: string;
  before: MoveState;
  after: MoveState;
}

// Field by field, so that `__typename` and the rest of a reply are not sent back.
const moveState = ({ shelf, dateStarted, dateRead, currentPage, reads }: MoveState): MoveState => ({
  shelf,
  dateStarted,
  dateRead,
  currentPage,
  reads: reads.map((read) => ({ id: read.id, dateStarted: read.dateStarted, dateRead: read.dateRead })),
});

// A failed read answers null: it costs the Undo, and must never stop the move.
const readEntry = (client: ApolloClient, profileId: string, bookId: string) =>
  client
    .query<EntryBeforeMoveData>({
      query: ENTRY_BEFORE_MOVE,
      variables: { id: profileId },
      fetchPolicy: 'no-cache',
      context: { queryDeduplication: false },
    })
    .then(({ data }) => data?.profile?.shelf.find((entry) => entry.book.id === bookId) ?? null)
    .catch((error: unknown) => {
      console.error('Could not read the book before moving it, so the move has no Undo', error);
      return null;
    });

/**
 * Runs a move and tells what it changed, or null when there is nothing to undo: the book was
 * new on the shelf, or stayed where it was. Call it from the move's turn in the queue.
 */
export async function makeMove<Saved extends MoveState & { id: string }>(
  client: ApolloClient,
  profileId: string,
  bookId: string,
  move: () => Promise<Saved>,
): Promise<{ saved: Saved; made: MoveMade | null }> {
  const before = await giveUpAfter(LONGEST_WAIT_MS, readEntry(client, profileId, bookId));
  const saved = await move();
  const moved = before !== null && before.shelf !== saved.shelf;
  return { saved, made: moved ? { entryId: saved.id, before: moveState(before), after: moveState(saved) } : null };
}
