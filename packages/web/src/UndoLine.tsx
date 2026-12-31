import { useEffect, useRef } from 'react';
import { focusClicked, focusIfLost } from './focus.ts';
import { Alert, Confirmation, FocusKeepingButton } from './ui.tsx';
import { useHeldPosition } from './useHeldPosition.ts';
import type { Undo } from './useUndo.ts';

export default function UndoLine({
  message,
  undo,
  onPress = () => void undo?.undo(),
  reserved,
  wraps,
}: {
  message: string | null;
  undo:
    (Pick<Undo, 'offered' | 'available' | 'undoing' | 'undone' | 'problem'> & { undo: () => Promise<unknown> }) | null;
  onPress?: (() => void) | undefined;
  reserved?: boolean;
  wraps?: boolean;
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
        <Confirmation reserved={reserved} wraps={wraps}>
          {message}
        </Confirmation>
        {message && undo?.offered && (
          // Hidden rather than removed once it cannot be used, so that nothing below moves up.
          <FocusKeepingButton
            ref={button}
            type="button"
            variant="soft"
            highContrast
            className={undone ? 'undo-spent' : undefined}
            style={{ visibility: undo.available ? undefined : 'hidden' }}
            unavailable={undo.undoing}
            onClick={(event) => {
              focusClicked(event);
              // What is said next can be shorter, and the line must not shrink under what is below it.
              // oxlint-disable-next-line react/immutability -- a DOM node from a ref, which the rule mistakes for state
              row.current!.style.minHeight = `${row.current!.getBoundingClientRect().height}px`;
              hold();
              onPress();
            }}
          >
            Undo
          </FocusKeepingButton>
        )}
      </div>
      {problem && <Alert>{problem}</Alert>}
    </>
  );
}
