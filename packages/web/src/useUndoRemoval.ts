import { useApolloClient } from '@apollo/client/react';
import { useState } from 'react';
import { isConflict } from './errors.ts';
import { CurrentReadsDocument, ProfilePageDocument, UndoRemovalDocument } from './queries.generated.ts';
import type { ShelfName } from './shelfMoves.ts';
import { useEdit } from './useEdit.ts';

export interface Removal {
  entryId: string;
  bookId: string;
  title: string;
}

export function useUndoRemoval(profileId: string, { entryId, bookId }: Removal) {
  const client = useApolloClient();
  const { run, busy } = useEdit();
  const [putBackOn, setPutBackOn] = useState<ShelfName | null>(null);
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function undo() {
    setProblem(null);
    await run(async () => {
      try {
        const { data } = await client.mutate({
          mutation: UndoRemovalDocument,
          variables: { profileId, bookId, shelfEntryId: entryId },
          refetchQueries: [ProfilePageDocument, CurrentReadsDocument],
        });
        setPutBackOn(data!.undoRemoval.shelf);
      } catch (error) {
        // Trying again could work after a dropped connection, but never after a refusal.
        setRefused(isConflict(error));
        throw error;
      }
    }, setProblem);
  }

  // Unlike a move's, this stays through other changes: the API says if it can still be done.
  return { offered: true, available: !refused && putBackOn === null, undoing: busy, undone: putBackOn, problem, undo };
}
