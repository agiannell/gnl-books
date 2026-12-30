import type { ApolloClient } from '@apollo/client';
import { EntryBeforeMoveDocument, type EntryBeforeMoveQuery } from './queries.generated.ts';
import { giveUpAfter } from './useCelebration.ts';

const LONGEST_WAIT_MS = 3000;

export type MoveState = Omit<NonNullable<NonNullable<EntryBeforeMoveQuery['profile']>['entry']>, 'id'>;

export interface MoveMade {
  entryId: string;
  before: MoveState;
  after: MoveState;
}

// Field by field, so that `__typename` and the rest of a reply are not sent back.
const moveState = ({ shelf, dateStarted, dateRead, currentPage, currentPercent, reads }: MoveState): MoveState => ({
  shelf,
  dateStarted,
  dateRead,
  currentPage,
  currentPercent,
  reads: reads.map((read) => ({ id: read.id, dateStarted: read.dateStarted, dateRead: read.dateRead })),
});

// A failed read must not stop the move.
const readEntry = (client: ApolloClient, profileId: string, bookId: string) =>
  client
    .query({
      query: EntryBeforeMoveDocument,
      variables: { id: profileId, bookId },
      fetchPolicy: 'no-cache',
      context: { queryDeduplication: false },
    })
    .then(({ data }) => data?.profile?.entry ?? null)
    .catch((error: unknown) => {
      console.error('Could not read the book before moving it, so the move has no Undo', error);
      return null;
    });

// Call it from the move's turn in the queue, or an earlier save can land after the book is read.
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
