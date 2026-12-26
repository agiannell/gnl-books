import { Button, Flex, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, useId, useState } from 'react';
import type { FinishAnswer, FinishChoice } from './finishAnswer.ts';
import { Alert, Field } from './ui.tsx';

const CHOICE_LABELS: Record<FinishChoice, string> = {
  'just-now': 'Just now',
  'pick-a-date': 'Pick a date',
  'a-while-ago': 'A while ago',
};

function PickedDate({ disabled, onPick, onCancel }: { disabled: boolean; onPick: (date: string) => void; onCancel: () => void }) {
  const [date, setDate] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!date) return setProblem('Pick the day you finished it');
    onPick(date);
  }

  return (
    <form noValidate onSubmit={save}>
      <Flex direction="column" gap="2">
        <Flex gap="2" align="end" wrap="wrap">
          <div style={{ flex: '1 1 10rem' }}>
            <Field label="Date finished">
              <TextField.Root autoFocus size="3" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
          </div>
          <Button type="submit" size="3" disabled={disabled}>
            Save
          </Button>
          <Button type="button" size="3" variant="soft" color="gray" onClick={onCancel}>
            Cancel
          </Button>
        </Flex>
        {problem && <Alert>{problem}</Alert>}
      </Flex>
    </form>
  );
}

// Last time's choice comes first, with focus, so a run of old books is one extra press each.
export default function FinishQuestion({
  choices = Object.keys(CHOICE_LABELS) as FinishChoice[],
  firstChoice,
  disabled = false,
  onAnswer,
  onCancel,
}: {
  choices?: FinishChoice[];
  firstChoice: FinishChoice;
  disabled?: boolean;
  onAnswer: (answer: FinishAnswer) => void;
  onCancel: () => void;
}) {
  const questionId = useId();
  const [picking, setPicking] = useState(false);
  const ordered = [firstChoice, ...choices.filter((choice) => choice !== firstChoice)];

  return (
    <Flex direction="column" gap="2" role="group" aria-labelledby={questionId}>
      <Text id={questionId} size="3" weight="medium">
        When did you finish it?
      </Text>
      {picking ? (
        <PickedDate
          disabled={disabled}
          onPick={(dateRead) => onAnswer({ choice: 'pick-a-date', dateRead })}
          onCancel={onCancel}
        />
      ) : (
        <Flex gap="2" wrap="wrap">
          {ordered.map((choice, position) => (
            <Button
              key={choice}
              autoFocus={position === 0}
              type="button"
              size="3"
              variant={position === 0 ? 'solid' : 'soft'}
              disabled={disabled}
              onClick={() => (choice === 'pick-a-date' ? setPicking(true) : onAnswer({ choice }))}
            >
              {CHOICE_LABELS[choice]}
            </Button>
          ))}
          <Button type="button" size="3" variant="soft" color="gray" onClick={onCancel}>
            Cancel
          </Button>
        </Flex>
      )}
    </Flex>
  );
}
