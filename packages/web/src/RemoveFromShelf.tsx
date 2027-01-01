import { Flex, Text } from '@radix-ui/themes';
import { useId, useRef, useState } from 'react';
import { focusBelowHeader, focusWithoutScrolling } from './focus.ts';
import { useParentSession } from './ParentSessionProvider.tsx';
import { RemoveFromShelfDocument } from './queries.generated.ts';
import Question from './Question.tsx';
import type { InTurn } from './turns.ts';
import { Alert, FocusKeepingButton, Panel, TextLink } from './ui.tsx';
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
  const warningId = useId();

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

  // Noted as the controls are removed: afterwards the focus is on the body, wherever it was before.
  const controlsHadFocus = useRef(false);
  const noteFocusOnRemoval = (controls: HTMLDivElement) => () => {
    controlsHadFocus.current = controls.contains(document.activeElement);
  };
  const takeOverFocus = (line: HTMLParagraphElement | null) => {
    if (!line || !controlsHadFocus.current) return;
    controlsHadFocus.current = false;
    focusWithoutScrolling(line.querySelector('a'));
  };

  if (!unlocked) {
    return (
      <Flex direction="column" gap="3">
        <Text as="p" size="2" color="gray" ref={takeOverFocus}>
          To take this book off the shelf, a parent unlocks <TextLink to="/settings">Settings</TextLink> first, then
          comes back here.
        </Text>
        {error && <Alert>{error}</Alert>}
      </Flex>
    );
  }

  return (
    <Panel id="remove-heading" title="Remove from shelf">
      <Flex direction="column" gap="3" align="start" ref={noteFocusOnRemoval}>
        <Text color="gray" id={warningId}>
          Take this book off {readerName}’s shelf, with its rating, review and reading history. You can undo this right
          afterward, but not later.
        </Text>
        <FocusKeepingButton
          ref={removeButton}
          type="button"
          color="red"
          variant="soft"
          size="3"
          className="below-header"
          aria-expanded={confirming}
          unavailable={busy}
          onClick={() => (confirming ? keep() : setConfirming(true))}
        >
          Remove from shelf
        </FocusKeepingButton>
        {confirming && (
          <Question
            question={`Remove “${title}” from ${readerName}’s shelf?`}
            describedBy={warningId}
            yes="Yes, remove it"
            no="Keep it"
            busy={busy}
            danger
            onYes={() => void remove()}
            onNo={keep}
          />
        )}
      </Flex>
      {error && <Alert>{error}</Alert>}
    </Panel>
  );
}
