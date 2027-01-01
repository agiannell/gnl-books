import { Flex, Text } from '@radix-ui/themes';
import { useEffect, useId, useRef } from 'react';
import { focusWithoutScrolling } from './focus.ts';
import { DOUBLE_PRESS_MS, pageJustMoved, scrollWithinSight } from './scrollWithinSight.ts';
import { FocusKeepingButton } from './ui.tsx';

export default function Question({
  question,
  yes,
  no,
  about,
  describedBy,
  busy = false,
  yesUnavailable = false,
  danger = false,
  onYes,
  onNo,
}: {
  question: string;
  yes: string;
  no: string;
  about?: string;
  describedBy?: string;
  busy?: boolean;
  yesUnavailable?: boolean;
  danger?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const questionId = useId();
  const group = useRef<HTMLDivElement>(null);

  useEffect(() => {
    focusWithoutScrolling(group.current);
    // Scrolling at once could put "yes" under the second half of a double press.
    // One the reader has left could move the page between two presses somewhere else.
    const scroll = setTimeout(() => {
      if (group.current?.contains(document.activeElement)) scrollWithinSight(group.current);
    }, DOUBLE_PRESS_MS);
    return () => clearTimeout(scroll);
  }, []);

  return (
    // The question takes the focus rather than "yes", so that a second Enter answers nothing.
    <div
      ref={group}
      className="below-header question"
      role="group"
      aria-labelledby={questionId}
      aria-describedby={describedBy}
      tabIndex={-1}
    >
      <Flex direction="column" gap="3" align="start">
        <Text as="p" size="3" id={questionId} color={danger ? 'red' : undefined}>
          {question}
        </Text>
        <Flex gap="3" wrap="wrap">
          <FocusKeepingButton
            type="button"
            size="3"
            color={danger ? 'red' : undefined}
            aria-label={about && `${yes}: ${about}`}
            unavailable={busy || yesUnavailable}
            // A scroll can bring "yes" under a finger that is about to tap again.
            onClick={() => !pageJustMoved() && onYes()}
          >
            {yes}
          </FocusKeepingButton>
          <FocusKeepingButton
            type="button"
            size="3"
            variant="soft"
            color="gray"
            aria-label={about && `${no}: ${about}`}
            unavailable={busy}
            onClick={onNo}
          >
            {no}
          </FocusKeepingButton>
        </Flex>
      </Flex>
    </div>
  );
}
