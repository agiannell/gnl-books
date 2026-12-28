import { Button, Flex, Text } from '@radix-ui/themes';
import { useId } from 'react';
import { focusBelowHeader } from './focus.ts';

/** A question asked in place before something is done. It takes the focus when it opens. */
export default function Question({ question, yes, no, busy, onYes, onNo }: {
  question: string;
  /** Each button's words say whom or what it is about. */
  yes: string;
  no: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const questionId = useId();
  return (
    // The question takes the focus rather than "yes", so that a second Enter answers nothing.
    <div ref={focusBelowHeader} className="below-header question" role="group" aria-labelledby={questionId} tabIndex={-1}>
      <Flex direction="column" gap="3" align="start">
        <Text as="p" size="3" id={questionId}>
          {question}
        </Text>
        <Flex gap="3" wrap="wrap">
          {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
          <Button type="button" size="3" aria-disabled={busy} data-disabled={busy || undefined} onClick={() => !busy && onYes()}>
            {yes}
          </Button>
          <Button
            type="button"
            size="3"
            variant="soft"
            color="gray"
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
