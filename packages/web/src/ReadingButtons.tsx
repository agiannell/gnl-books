import { Button, Flex, Text } from '@radix-ui/themes';
import { type MouseEvent, type Ref, useEffect, useRef, useState } from 'react';
import { focusBelowHeader } from './focus.ts';
import { Alert } from './ui.tsx';

type Press = (reportFailure: (message: string) => void) => void;

export function StartButton({ label, start, busy, buttonRef }: {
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

export function StopReadingAgain({ stop, busy, pageLogged, onAsk }: {
  stop: Press;
  busy: boolean;
  pageLogged: boolean;
  onAsk: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirming) focusBelowHeader(confirmButton.current);
  }, [confirming]);

  function send(event: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    event.currentTarget.focus({ preventScroll: true });
    setProblem(null);
    stop(setProblem);
  }

  function keepReading() {
    stopButton.current?.focus({ preventScroll: true });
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
        aria-disabled={busy}
        data-disabled={busy || undefined}
        onClick={(event) => {
          if (!pageLogged) return send(event);
          onAsk();
          setConfirming(true);
        }}
      >
        Stop reading it again
      </Button>
      {confirming && (
        <Flex direction="column" gap="2">
          <Text size="3" role="status">
            Stop reading it again? It goes back to Read, with its earlier reads.
          </Text>
          <Flex gap="2">
            <Button
              ref={confirmButton}
              type="button"
              size="3"
              className="below-header"
              aria-disabled={busy}
              data-disabled={busy || undefined}
              onClick={send}
            >
              Stop
            </Button>
            <Button type="button" size="3" variant="soft" color="gray" onClick={keepReading}>
              Keep reading
            </Button>
          </Flex>
        </Flex>
      )}
      {problem && <Alert>{problem}</Alert>}
    </Flex>
  );
}
