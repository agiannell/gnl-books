import { MAX_PIN_DIGITS } from '@gnl-books/limits';
import { TextField } from '@radix-ui/themes';
import { type Ref, useEffect } from 'react';

export default function PinBox({
  value,
  onChange,
  ref,
}: {
  value: string;
  onChange: (pin: string) => void;
  ref?: Ref<HTMLInputElement>;
}) {
  useEffect(() => {
    document.fonts
      .load('1em "PIN Dots"')
      .catch((error: unknown) => console.error('The PIN box font did not load', error));
  }, []);

  return (
    <TextField.Root
      ref={ref}
      className="pin-box"
      size="3"
      type="password"
      inputMode="numeric"
      // Not "off": Chrome still offers to save a password box, but not a one-time code.
      autoComplete="one-time-code"
      maxLength={MAX_PIN_DIGITS}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
