import { Button, Flex, Text } from '@radix-ui/themes';
import { useState } from 'react';
import { Link } from 'react-router';
import { useParentSession } from './ParentSessionProvider.tsx';
import { REMOVE_FROM_SHELF } from './queries.ts';
import type { InTurn } from './turns.ts';
import { Alert, Panel } from './ui.tsx';
import { dropFromCache, useEdit } from './useEdit.ts';

/**
 * Takes a book off a reader's shelf, which is parent-only because it deletes their rating, review and
 * reading history. While locked it only points to Settings: a PIN box on the page children use most
 * invited guesses, and five wrong ones lock the family out of every parent action. The API checks the
 * unlock as well. Asks once more before it deletes, and calls `onRemoved` when it has.
 */
export default function RemoveFromShelf({
  entryId,
  title,
  readerName,
  inTurn,
  onLeavingCache,
  onRemoved,
}: {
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

  // If the unlock runs out, the question goes with it: coming back to the page after unlocking again must not
  // find a half-answered "are you sure" waiting. (State adjusted while rendering, as React advises, rather than in an effect.)
  const [wasUnlocked, setWasUnlocked] = useState(unlocked);
  if (unlocked !== wasUnlocked) {
    setWasUnlocked(unlocked);
    if (!unlocked) setConfirming(false);
  }

  const remove = async () => {
    const removed = await edit({
      mutation: REMOVE_FROM_SHELF,
      variables: { shelfEntryId: entryId },
      update: (cache) => {
        onLeavingCache();
        dropFromCache('ShelfEntry', entryId)(cache);
      },
    });
    if (removed) onRemoved();
  };

  return (
    <Panel id="remove-heading" title="Remove from shelf">
      {!unlocked ? (
        <Flex direction="column" gap="3" align="start">
          <Text color="gray">Only a parent can take a book off a shelf. Unlock in Settings, then come back to this page.</Text>
          <Button asChild variant="soft" color="gray" size="3">
            <Link to="/settings">Go to Settings</Link>
          </Button>
        </Flex>
      ) : confirming ? (
        <Flex direction="column" gap="3" align="start">
          <Text color="red">
            Remove “{title}” from {readerName}’s shelf? Its rating, review and reading history go too. This cannot be undone.
          </Text>
          <Flex gap="3" wrap="wrap">
            <Button type="button" color="red" size="3" disabled={busy} onClick={() => void remove()}>
              Yes, remove it
            </Button>
            <Button type="button" variant="soft" color="gray" size="3" disabled={busy} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </Flex>
        </Flex>
      ) : (
        <Flex direction="column" gap="3" align="start">
          <Text color="gray">Take this book off {readerName}’s shelf, with its rating, review and reading history.</Text>
          <Button type="button" color="red" variant="soft" size="3" onClick={() => setConfirming(true)}>
            Remove from shelf
          </Button>
        </Flex>
      )}
      {error && <Alert>{error}</Alert>}
    </Panel>
  );
}
