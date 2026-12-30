import { Button, Flex, Text, TextField } from '@radix-ui/themes';
import { type CSSProperties, type ReactNode, type Ref, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { showWholeAfterTab } from './focus.ts';
import { type DateEntry, otherForm } from './partialDateEntry.ts';
import { Alert, Field } from './ui.tsx';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const SWITCH_WORDS = { month: 'I know the exact day', day: 'I only know the month or year' };

export default function PartialDateField({
  title,
  name,
  entry,
  problem,
  onChange,
  firstFieldRef,
  autoFocus,
  style,
  children,
}: {
  title: string;
  name: 'Start date' | 'Finish date';
  entry: DateEntry;
  problem: string | null;
  onChange: (entry: DateEntry) => void;
  firstFieldRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const problemId = useId();
  const container = useRef<HTMLDivElement>(null);
  const problemPlace = useRef<HTMLDivElement>(null);
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const firstFieldProblem = { 'aria-invalid': problem !== null, 'aria-describedby': problem ? problemId : undefined };

  function switchForm() {
    // The message goes, but its room stays, so that nothing below moves up.
    if (problemPlace.current) setKeptHeight(problemPlace.current.getBoundingClientRect().height);
    // Drawn first, so that the field to focus is there.
    flushSync(() => onChange(otherForm(entry)));
    container.current!.querySelector('input')!.focus();
  }

  return (
    <Flex
      ref={container}
      direction="column"
      gap="2"
      role="group"
      aria-label={name}
      style={{ maxWidth: '22rem', ...style }}
    >
      <Flex direction="column" gap="2" className="below-header">
        <Text size="2" weight="bold">
          {title}
        </Text>
        {entry.form === 'month' ? (
          <Flex gap="2">
            <div style={{ flex: '1 1 4.5rem', minWidth: 0 }}>
              <Field label="Year">
                <TextField.Root
                  {...firstFieldProblem}
                  key="year"
                  ref={firstFieldRef}
                  autoFocus={autoFocus}
                  size="3"
                  inputMode="numeric"
                  autoComplete="off"
                  value={entry.year}
                  onChange={(event) => onChange({ ...entry, year: event.target.value })}
                />
              </Field>
            </div>
            <div style={{ flex: '2 1 7rem', minWidth: 0 }}>
              <Field label="Month">
                <select
                  className="native"
                  value={entry.month}
                  onChange={(event) => onChange({ ...entry, month: event.target.value })}
                >
                  <option value="">Not sure</option>
                  {MONTHS.map((month, index) => (
                    <option key={month} value={String(index + 1).padStart(2, '0')}>
                      {month}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Flex>
        ) : (
          <Field label="Exact day">
            <TextField.Root
              {...firstFieldProblem}
              key="day"
              ref={firstFieldRef}
              autoFocus={autoFocus}
              size="3"
              type="date"
              onKeyUp={showWholeAfterTab}
              value={entry.day}
              onChange={(event) => onChange({ ...entry, day: event.target.value })}
            />
          </Field>
        )}
        {(problem || keptHeight !== null) && (
          <div ref={problemPlace} id={problemId} style={{ minHeight: keptHeight ?? undefined }}>
            {problem && <Alert>{problem}</Alert>}
          </div>
        )}
      </Flex>
      <Button
        type="button"
        size="2"
        variant="soft"
        color="gray"
        aria-label={`${SWITCH_WORDS[entry.form]}: ${name.toLowerCase()}`}
        // Narrow enough to stay on one line on a 320px phone.
        style={{ alignSelf: 'flex-start', paddingInline: 'var(--space-2)', whiteSpace: 'nowrap' }}
        onClick={switchForm}
      >
        {SWITCH_WORDS[entry.form]}
      </Button>
      {children}
    </Flex>
  );
}
