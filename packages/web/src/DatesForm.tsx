import { Flex } from '@radix-ui/themes';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { focusBelowHeader, focusClicked, focusProblem, refocus } from './focus.ts';
import { formatDate } from './format.ts';
import PartialDateField from './PartialDateField.tsx';
import { type DateEntry, dateRefusedAsFuture, entryDate, entryFor } from './partialDateEntry.ts';
import Question from './Question.tsx';
import { Alert, Confirmation, FocusKeepingButton } from './ui.tsx';
import { useFocusAfterQuestion } from './useFocusAfterQuestion.ts';
import { useHeldPosition } from './useHeldPosition.ts';

const DATE_WORDS = {
  dateStarted: { label: 'Date started', name: 'Start date' },
  dateRead: { label: 'Date finished', name: 'Finish date' },
} as const;
export type DateField = keyof typeof DATE_WORDS;
export type DateChanges = Partial<Record<DateField, string | null>>;

export default function DatesForm({
  fields,
  savedDates,
  recentStart,
  busy,
  onSave,
  focusOnOpen,
  children,
}: {
  fields: DateField[];
  savedDates: Partial<Record<DateField, string | null>>;
  /** A book being read was started lately enough for the day to be known. */
  recentStart?: boolean;
  busy: boolean;
  onSave: (changes: DateChanges, reportFailure: (message: string) => void) => Promise<boolean>;
  focusOnOpen?: DateField;
  children?: ReactNode;
}) {
  // Holds a field only once the reader types in it or switches, so that a date changed elsewhere still shows.
  const [typed, setTyped] = useState<Partial<Record<DateField, DateEntry>>>({});
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<DateField, string>>>({});
  const inputs = useRef<Partial<Record<DateField, HTMLInputElement | null>>>({});
  const saved = (field: DateField) => savedDates[field] ?? '';
  const shown = (field: DateField) =>
    typed[field] ?? entryFor(saved(field), field === 'dateStarted' && recentStart ? 'day' : 'month');
  const changed = fields.filter((field) => {
    if (!typed[field]) return false;
    const entered = entryDate(typed[field]);
    return 'problem' in entered || (entered.date !== null && entered.date !== saved(field));
  });
  const unavailable = busy || changed.length === 0;

  const [asking, setAsking] = useState<{ field: DateField; date: string } | null>(null);
  if (asking && saved(asking.field) !== asking.date) setAsking(null);
  const forgetButtons = useRef<Partial<Record<DateField, HTMLButtonElement | null>>>({});
  const askedField = useRef<DateField>(fields[0]!);
  useFocusAfterQuestion(asking !== null, () => {
    const field = askedField.current;
    // The button is hidden once there is no date to forget.
    return (saved(field) ? forgetButtons.current[field] : inputs.current[field]) ?? null;
  });
  const { row: saveRow, hold, release } = useHeldPosition<HTMLDivElement>(!busy);

  useEffect(() => {
    if (focusOnOpen) focusBelowHeader(inputs.current[focusOnOpen] ?? null);
  }, [focusOnOpen]);

  function submit(pressed: Element | null) {
    const changes: DateChanges = {};
    const problems: Partial<Record<DateField, string>> = {};
    // Every field, as a half-typed day fires no change event.
    for (const field of fields) {
      const entered = entryDate(shown(field), inputs.current[field]!.validity.badInput);
      if ('problem' in entered) problems[field] = entered.problem;
      else if (changed.includes(field)) changes[field] = entered.date;
    }

    const wrong = fields.find((field) => problems[field]);
    if (!wrong) {
      setFieldProblems({});
      if (changed.length > 0) void save(changes, pressed);
      return;
    }
    setAnnouncement('');
    setProblem(null);
    release();
    flushSync(() => setFieldProblems(problems));
    focusProblem(inputs.current[wrong]!);
  }

  async function save(changes: DateChanges, pressed: Element | null) {
    const sent = fields.filter((field) => field in changes);
    const typedAtPress = typed;
    const focusedAtPress = document.activeElement;
    setAnnouncement('');
    setProblem(null);
    setFieldProblems((now) => ({ ...now, [sent[0]!]: undefined }));
    // What is above can grow or shrink by a line.
    hold();

    function reportFailure(message: string) {
      const field = dateRefusedAsFuture(message);
      if (!field || !changes[field]) return setProblem(message);
      // Enter in the other date's field leaves focus there, not on the button.
      const readerWaits = [document.body, pressed, focusedAtPress].includes(document.activeElement as HTMLElement);
      // Or the Save row stays put, with the field and its message off the screen.
      if (readerWaits) release();
      flushSync(() => setFieldProblems({ [field]: message }));
      if (readerWaits) focusProblem(inputs.current[field]!);
    }
    if (!(await onSave(changes, reportFailure))) return;
    refocus(inputs.current[sent[0]!] ?? null, pressed);

    setTyped((now) => {
      const left = { ...now };
      for (const field of fields) {
        const entry = now[field];
        if (!entry || entry !== typedAtPress[field]) continue;
        const entered = entryDate(entry);
        if (field in changes || ('date' in entered && entered.date === null)) delete left[field];
      }
      return left;
    });
    const what = sent.length > 1 ? 'Dates' : DATE_WORDS[sent[0]!].name;
    setAnnouncement(`${what} ${changes[sent[0]!] ? 'saved' : 'cleared'}`);
  }

  function ask(field: DateField) {
    setAnnouncement('');
    setProblem(null);
    askedField.current = field;
    setAsking({ field, date: saved(field) });
  }

  function keep() {
    setProblem(null);
    setAsking(null);
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          submit((event.nativeEvent as SubmitEvent).submitter);
        }}
      >
        <Flex direction="column" gap="3" align="start">
          <Flex gap="4" wrap="wrap" width="100%">
            {fields.map((field) => (
              <PartialDateField
                key={field}
                title={DATE_WORDS[field].label}
                name={DATE_WORDS[field].name}
                entry={shown(field)}
                problem={fieldProblems[field] ?? null}
                firstFieldRef={(input) => void (inputs.current[field] = input)}
                style={{ flex: '1 1 13rem', minWidth: 0 }}
                onChange={(entry) => {
                  setTyped((now) => ({ ...now, [field]: entry }));
                  setFieldProblems((now) => ({ ...now, [field]: undefined }));
                  setAsking(null);
                  setAnnouncement('');
                  setProblem(null);
                }}
              >
                {/* Hidden, not removed, so that nothing below moves when a date comes or goes. */}
                <FocusKeepingButton
                  ref={(button) => void (forgetButtons.current[field] = button)}
                  type="button"
                  size="2"
                  variant="soft"
                  color="gray"
                  className="below-header"
                  aria-expanded={asking?.field === field}
                  unavailable={busy}
                  style={{
                    alignSelf: 'flex-start',
                    paddingInline: 'var(--space-2)',
                    visibility: saved(field) ? undefined : 'hidden',
                  }}
                  onClick={(event) => {
                    focusClicked(event);
                    if (asking?.field === field) keep();
                    else ask(field);
                  }}
                >
                  I don’t remember
                </FocusKeepingButton>
              </PartialDateField>
            ))}
          </Flex>
          <Flex ref={saveRow} gap="3" wrap="wrap">
            <FocusKeepingButton
              type="submit"
              size="3"
              unavailable={unavailable}
              // A half-typed date fires no change event, so only a press finds it.
              answersPress={!busy}
              onClick={focusClicked}
            >
              {fields.length > 1 ? 'Save dates' : 'Save date'}
            </FocusKeepingButton>
            {children}
          </Flex>
          {/* Below the buttons, so that opening it moves none of them. */}
          {asking && (
            <Question
              key={asking.field}
              question={`Clear the ${DATE_WORDS[asking.field].label.toLowerCase()}, ${formatDate(asking.date)}?`}
              yes="Clear it"
              no="Keep it"
              busy={busy}
              onYes={() => void save({ [asking.field]: null }, document.activeElement)}
              onNo={keep}
            />
          )}
        </Flex>
      </form>
      <Confirmation reserved>{announcement}</Confirmation>
      {problem && <Alert>{problem}</Alert>}
    </>
  );
}
