import { Button, Flex, Text } from '@radix-ui/themes';
import { useEffect, useId, useRef } from 'react';
import { focusWithoutScrolling } from './focus.ts';
import { DOUBLE_PRESS_MS, pageJustMoved, scrollWithinSight } from './scrollWithinSight.ts';

export default function Question({
  question,
  yes,
  no,
  about,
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
  busy?: boolean;
  yesUnavailable?: boolean;
  danger?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const yesOff = busy || yesUnavailable;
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
    <div ref={group} className="below-header question" role="group" aria-labelledby={questionId} tabIndex={-1}>
      <Flex direction="column" gap="3" align="start">
        <Text as="p" size="3" id={questionId} color={danger ? 'red' : undefined}>
          {question}
        </Text>
        <Flex gap="3" wrap="wrap">
          {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
          <Button
            type="button"
            size="3"
            color={danger ? 'red' : undefined}
            aria-label={about && `${yes}: ${about}`}
            aria-disabled={yesOff}
            data-disabled={yesOff || undefined}
            // A scroll can bring "yes" under a finger that is about to tap again.
            onClick={() => !yesOff && !pageJustMoved() && onYes()}
          >
            {yes}
          </Button>
          <Button
            type="button"
            size="3"
            variant="soft"
            color="gray"
            aria-label={about && `${no}: ${about}`}
            aria-disabled={busy}
            data-disabled={busy || undefined}
            onClick={() => !busy && onNo()}
          >
            {no}
          </Button>
        </Flex>
      </Flex>
    </div>
  );
}
