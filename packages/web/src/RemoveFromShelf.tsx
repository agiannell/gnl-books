import { Button, Flex, Text } from '@radix-ui/themes';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { focusBelowHeader } from './focus.ts';
import { useParentSession } from './ParentSessionProvider.tsx';
import { RemoveFromShelfDocument } from './queries.generated.ts';
import Question from './Question.tsx';
import type { InTurn } from './turns.ts';
import { Alert, Panel } from './ui.tsx';
import { clearCachedEntry, dropFromCache, useEdit } from './useEdit.ts';

/**
 * Takes a book off a reader's shelf, which is parent-only because it takes away their rating, review and
 * reading history. While locked it only points to Settings: a PIN box on the page children use most
 * invited guesses, and five wrong ones lock the family out of every parent action. The API checks the
 * unlock as well. Asks once more before it removes, and calls `onRemoved` when it has.
 */
export default function RemoveFromShelf({
  profileId,
  entryId,
  title,
  readerName,
  inTurn,
  onLeavingCache,
  onRemoved,
}: {
  profileId: string;
  entryId: string;
  title: string;
  readerName: string;
  inTurn: InTurn;
  /** So that the page can stop showing it. */
  onLeavingCache: () => void;
  onRemoved: () => void;
}) {
  const { unlocked } = useParentSession();
  const { edit, busy, error } = useEdit(inTurn);
  const [confirming, setConfirming] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);

  function keep() {
    focusBelowHeader(removeButton.current);
    setConfirming(false);
  }

  // If the unlock runs out, the question goes with it: coming back to the page after unlocking again must not
  // find a half-answered "are you sure" waiting. (State adjusted while rendering, as React advises, rather than in an effect.)
  const [wasUnlocked, setWasUnlocked] = useState(unlocked);
  if (unlocked !== wasUnlocked) {
    setWasUnlocked(unlocked);
    if (!unlocked) setConfirming(false);
  }

  const remove = async () => {
    const removed = await edit({
      mutation: RemoveFromShelfDocument,
      variables: { shelfEntryId: entryId },
      update: (cache) => {
        onLeavingCache();
        clearCachedEntry(profileId, entryId)(cache);
        dropFromCache('ShelfEntry', entryId)(cache);
      },
    });
    if (removed) onRemoved();
  };

  return (
    <Panel id="remove-heading" title="Remove from shelf">
      {!unlocked ? (
        <Flex direction="column" gap="3" align="start">
          <Text color="gray">
            Only a parent can take a book off a shelf. Unlock in Settings, then come back to this page.
          </Text>
          <Button asChild variant="soft" color="gray" size="3">
            <Link to="/settings">Go to Settings</Link>
          </Button>
        </Flex>
      ) : (
        <Flex direction="column" gap="3" align="start">
          <Text color="gray">
            Take this book off {readerName}’s shelf, with its rating, review and reading history.
          </Text>
          {/* Not `disabled`, which would drop the focus while the book is removed. */}
          <Button
            ref={removeButton}
            type="button"
            color="red"
            variant="soft"
            size="3"
            className="below-header"
            aria-expanded={confirming}
            aria-disabled={busy}
            data-disabled={busy || undefined}
            onClick={() => !busy && (confirming ? keep() : setConfirming(true))}
          >
            Remove from shelf
          </Button>
          {confirming && (
            <Question
              question={`Remove “${title}” from ${readerName}’s shelf? Its rating, review and reading history go too. You can undo this right afterward, but not later.`}
              yes="Yes, remove it"
              no="Keep it"
              busy={busy}
              danger
              onYes={() => void remove()}
              onNo={keep}
            />
          )}
        </Flex>
      )}
      {error && <Alert>{error}</Alert>}
    </Panel>
  );
}
