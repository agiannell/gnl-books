import { Flex, Text } from '@radix-ui/themes';
import { useId } from 'react';
import { chooseColors, type ColorChoice, useColorChoice } from './colorChoice.ts';

const CHOICES: { value: ColorChoice; label: string }[] = [
  { value: 'device', label: 'Same as this device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export default function ColorChooser() {
  const chosen = useColorChoice();
  const name = useId();
  return (
    <fieldset className="color-chooser">
      <Text asChild size="2" weight="medium">
        <legend>Colors</legend>
      </Text>
      <Flex direction={{ initial: 'column', xs: 'row' }} gapX="5">
        {CHOICES.map(({ value, label }) => (
          <Text as="label" size="3" key={value}>
            <input
              type="radio"
              name={name}
              value={value}
              checked={chosen === value}
              onChange={() => chooseColors(value)}
            />
            {label}
          </Text>
        ))}
      </Flex>
    </fieldset>
  );
}
