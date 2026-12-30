import { Button, Flex } from '@radix-ui/themes';
import { type MouseEvent, type Ref, useRef, useState } from 'react';
import { focusBelowHeader } from './focus.ts';
import Question from './Question.tsx';
import { Alert } from './ui.tsx';

type Press = (reportFailure: (message: string) => void) => void;

export function StartButton({
  label,
  start,
  busy,
  buttonRef,
}: {
  label: string;
  start: Press;
  busy: boolean;
  buttonRef?: Ref<HTMLButtonElement> | undefined;
}) {
  const [problem, setProblem] = useState<string | null>(null);

  const [labelBefore, setLabelBefore] = useState(label);
  if (label !== labelBefore) {
    setLabelBefore(label);
    setProblem(null);
  }

  function press(event: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    // Safari does not focus a button that is clicked.
    event.currentTarget.focus({ preventScroll: true });
    setProblem(null);
    start(setProblem);
  }

  return (
    <Flex direction="column" gap="3" align="start">
      {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
      <Button
        ref={buttonRef}
        type="button"
        size="3"
        className="below-header"
        aria-disabled={busy}
        data-disabled={busy || undefined}
        onClick={press}
      >
        {label}
      </Button>
      {problem && <Alert>{problem}</Alert>}
    </Flex>
  );
}

export function StopReadingAgain({
  stop,
  busy,
  progressLogged,
  onAsk,
}: {
  stop: Press;
  busy: boolean;
  progressLogged: boolean;
  onAsk: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stopButton = useRef<HTMLButtonElement>(null);

  function send() {
    setProblem(null);
    stop(setProblem);
  }

  function keepReading() {
    focusBelowHeader(stopButton.current);
    setConfirming(false);
  }

  return (
    <Flex direction="column" gap="3" align="start">
      <Button
        ref={stopButton}
        type="button"
        size="3"
        variant="soft"
        color="gray"
        className="below-header"
        aria-expanded={progressLogged ? confirming : undefined}
        aria-disabled={busy}
        data-disabled={busy || undefined}
        onClick={(event) => {
          if (confirming) return keepReading();
          if (!progressLogged) {
            if (busy) return;
            event.currentTarget.focus({ preventScroll: true });
            return send();
          }
          onAsk();
          setConfirming(true);
        }}
      >
        Stop reading it again
      </Button>
      {confirming && (
        <Question
          question="Stop reading it again? It goes back to Read, with its earlier reads."
          yes="Stop"
          no="Keep reading"
          yesUnavailable={busy}
          onYes={send}
          onNo={keepReading}
        />
      )}
      {problem && <Alert>{problem}</Alert>}
    </Flex>
  );
}
