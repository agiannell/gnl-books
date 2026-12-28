import { Button } from '@radix-ui/themes';
import { useEffect, useRef } from 'react';
import { focusClicked, focusIfLost } from './focus.ts';
import { Alert, Confirmation } from './ui.tsx';
import { useHeldPosition } from './useHeldPosition.ts';
import type { Undo } from './useUndo.ts';

/** A move's confirmation with its Undo beside it, outside the live region. */
export default function UndoLine({ message, undo, onPress = () => void undo?.undo(), reserved }: {
  message: string | null;
  undo: Undo | null;
  onPress?: (() => void) | undefined;
  reserved?: boolean;
}) {
  const { row, hold } = useHeldPosition<HTMLDivElement>(!undo?.undoing);
  const undone = Boolean(undo?.undone);
  const problem = undo?.problem ?? null;
  const button = useRef<HTMLButtonElement>(null);

  // The button goes with a finished or refused undo, and its focus must not.
  useEffect(() => {
    if ((undone || problem) && !undo?.available) focusIfLost(row.current, button.current);
  }, [undone, problem, undo?.available, row]);

  const taken = Boolean(message || problem);
  return (
    <>
      <div ref={row} tabIndex={-1} className={`below-header ${reserved || taken ? 'undo-line' : 'undo-line-empty'}`}>
        <Confirmation reserved={reserved}>{message}</Confirmation>
        {message && undo?.offered && (
          // Hidden rather than removed once it cannot be used, so that nothing below moves up.
          // Not `disabled`, which would drop the focus before a refusal can be shown.
          <Button
            ref={button}
            type="button"
            variant="soft"
            style={{ visibility: undo.available ? undefined : 'hidden' }}
            aria-disabled={undo.undoing}
            data-disabled={undo.undoing || undefined}
            onClick={(event) => {
              if (undo.undoing) return;
              focusClicked(event);
              hold();
              onPress();
            }}
          >
            Undo
          </Button>
        )}
      </div>
      {problem && <Alert>{problem}</Alert>}
    </>
  );
}
