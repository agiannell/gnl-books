import { Button, Flex, Text } from '@radix-ui/themes';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { FinishAnswer, FinishChoice } from './finishAnswer.ts';
import { focusProblem } from './focus.ts';
import PartialDateField from './PartialDateField.tsx';
import { entryDate, entryFor } from './partialDateEntry.ts';
import { FocusKeepingButton } from './ui.tsx';

const CHOICE_LABELS: Record<FinishChoice, string> = {
  'just-now': 'Just now',
  'pick-a-date': 'Pick a date',
  'a-while-ago': 'A while ago',
};

export interface RefusedDate {
  dateRead: string;
  message: string;
  takeFocus: boolean;
}

const NOTHING_ENTERED = { month: 'Enter the year you finished it', day: 'Pick the day you finished it' };

function PickedDate({
  refused,
  unavailable,
  onPick,
  onCancel,
}: {
  refused?: RefusedDate;
  unavailable: boolean;
  onPick: (date: string) => void;
  onCancel: () => void;
}) {
  const [entry, setEntry] = useState(() => entryFor(refused?.dateRead ?? null, 'month'));
  const [problem, setProblem] = useState(refused?.message ?? null);
  const firstField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (refused?.takeFocus) focusProblem(firstField.current!);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only as the form opens
  }, []);

  function save(event: FormEvent) {
    event.preventDefault();
    if (unavailable) return;
    const entered = entryDate(entry, firstField.current!.validity.badInput);
    if ('date' in entered && entered.date) return onPick(entered.date);
    flushSync(() => setProblem('problem' in entered ? entered.problem : NOTHING_ENTERED[entry.form]));
    focusProblem(firstField.current!);
  }

  return (
    <form noValidate onSubmit={save}>
      <Flex direction="column" gap="3">
        <PartialDateField
          title="Date finished"
          name="Finish date"
          entry={entry}
          problem={problem}
          firstFieldRef={firstField}
          autoFocus={!refused}
          onChange={(changed) => {
            setEntry(changed);
            setProblem(null);
          }}
        />
        <Flex gap="2" wrap="wrap">
          <FocusKeepingButton type="submit" size="3" unavailable={unavailable}>
            Save
          </FocusKeepingButton>
          <Button type="button" size="3" variant="soft" color="gray" onClick={onCancel}>
            Cancel
          </Button>
        </Flex>
      </Flex>
    </form>
  );
}

// Last time's choice comes first, with focus, so a run of old books is one extra press each.
export default function FinishQuestion({
  choices = Object.keys(CHOICE_LABELS) as FinishChoice[],
  firstChoice,
  refused,
  unavailable = false,
  onAnswer,
  onCancel,
}: {
  choices?: FinishChoice[];
  firstChoice: FinishChoice;
  refused?: RefusedDate;
  unavailable?: boolean;
  onAnswer: (answer: FinishAnswer) => void;
  onCancel: () => void;
}) {
  const questionId = useId();
  const [picking, setPicking] = useState(refused !== undefined);
  const ordered = [firstChoice, ...choices.filter((choice) => choice !== firstChoice)];

  return (
    <Flex direction="column" gap="2" role="group" aria-labelledby={questionId}>
      <Text id={questionId} size="3" weight="medium">
        When did you finish it?
      </Text>
      {picking ? (
        <PickedDate
          refused={refused}
          unavailable={unavailable}
          onPick={(dateRead) => onAnswer({ choice: 'pick-a-date', dateRead })}
          onCancel={onCancel}
        />
      ) : (
        <Flex gap="2" wrap="wrap">
          {ordered.map((choice, position) => (
            <FocusKeepingButton
              key={choice}
              autoFocus={position === 0}
              type="button"
              size="3"
              variant={position === 0 ? 'solid' : 'soft'}
              // On a solid button this would turn the orange brown.
              highContrast={position !== 0}
              unavailable={unavailable}
              onClick={() => (choice === 'pick-a-date' ? setPicking(true) : onAnswer({ choice }))}
            >
              {CHOICE_LABELS[choice]}
            </FocusKeepingButton>
          ))}
          <Button type="button" size="3" variant="soft" color="gray" onClick={onCancel}>
            Cancel
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
