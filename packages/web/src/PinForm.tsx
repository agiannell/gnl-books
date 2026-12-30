import { MAX_PIN_DIGITS, MIN_PIN_DIGITS, PIN_PATTERN } from '@gnl-books/limits';
import { Flex } from '@radix-ui/themes';
import { type FormEvent, useRef, useState } from 'react';
import { useParentSession } from './ParentSessionProvider.tsx';
import PinBox from './PinBox.tsx';
import { Alert, Field, FocusKeepingButton } from './ui.tsx';
import { refocus } from './focus.ts';
import { formatClockTime } from './format.ts';

/** "Try again at 3:45 PM", "Try again tomorrow at 1:15 AM", or "Try again later" with no time. */
function retryText(retryAt: Date | null) {
  if (!retryAt || Number.isNaN(retryAt.getTime())) return 'Try again later.';

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = retryAt.toDateString() === tomorrow.toDateString() ? 'tomorrow ' : '';
  return `Try again ${day}at ${formatClockTime(retryAt)}.`;
}

/**
 * The parent PIN box: asks the API, says how many tries are left or when a lockout ends, and empties
 * itself either way. A right PIN unlocks the app (see ParentSessionProvider), so whatever is waiting on
 * the unlock appears by itself.
 */
export default function PinForm() {
  const { unlock } = useParentSession();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A second press can arrive before `busy` is drawn, and would use up a try.
  const checking = useRef(false);
  const pinBox = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (checking.current) return;
    const pressed = document.activeElement;
    // The API does not count a malformed PIN as a wrong guess, but checking here saves the round trip.
    if (!PIN_PATTERN.test(pin)) {
      refocus(pinBox.current, pressed);
      return setMessage(`The PIN is ${MIN_PIN_DIGITS} to ${MAX_PIN_DIGITS} digits`);
    }
    setMessage(null);
    checking.current = true;
    setBusy(true);
    const result = await unlock(pin);
    checking.current = false;
    setBusy(false);
    // Wrong or not, the PIN does not stay on screen or in the box.
    setPin('');
    if (result.ok) return;
    refocus(pinBox.current, pressed);
    if (result.reason === 'incorrect') {
      setMessage(
        result.attemptsRemaining === null
          ? 'Incorrect PIN'
          : `Incorrect PIN. ${result.attemptsRemaining} ${result.attemptsRemaining === 1 ? 'try' : 'tries'} left`,
      );
    } else if (result.reason === 'locked') {
      setMessage(`Too many wrong PINs. ${retryText(result.retryAt)}`);
    } else {
      setMessage(`Something went wrong: ${result.message}`);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Flex direction="column" gap="4" align="stretch">
        <Field label="Parent PIN">
          <PinBox ref={pinBox} value={pin} onChange={setPin} />
        </Field>
        <FocusKeepingButton type="submit" size="3" unavailable={busy}>
          Unlock
        </FocusKeepingButton>
        {message && <Alert>{message}</Alert>}
      </Flex>
    </form>
  );
}
