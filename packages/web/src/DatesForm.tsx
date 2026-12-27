import { Button, Flex, TextField } from '@radix-ui/themes';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { focusBelowHeader, focusClicked, refocus } from './focus.ts';
import { Alert, Confirmation, Field } from './ui.tsx';
import { useHeldPosition } from './useHeldPosition.ts';

const DATE_WORDS = {
  dateStarted: { label: 'Date started', name: 'Start date' },
  dateRead: { label: 'Date finished', name: 'Finish date' },
};
export type DateField = keyof typeof DATE_WORDS;
export type DateChanges = Partial<Record<DateField, string | null>>;

export default function DatesForm({ fields, savedDates, busy, onSave, focusOnOpen, children }: {
  fields: DateField[];
  savedDates: Partial<Record<DateField, string | null>>;
  busy: boolean;
  onSave: (changes: DateChanges, reportFailure: (message: string) => void) => Promise<boolean>;
  focusOnOpen?: DateField;
  children?: ReactNode;
}) {
  // Holds a field only once the reader types in it, so that a date changed elsewhere still shows.
  const [typed, setTyped] = useState<Partial<Record<DateField, string>>>({});
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<DateField, HTMLInputElement | null>>>({});
  const { row: saveRow, hold } = useHeldPosition<HTMLDivElement>(!busy);
  const saved = (field: DateField) => savedDates[field] ?? '';
  const changed = fields.filter((field) => typed[field] && typed[field] !== saved(field));
  const unavailable = busy || changed.length === 0;

  useEffect(() => {
    if (focusOnOpen) focusBelowHeader(inputs.current[focusOnOpen] ?? null);
  }, [focusOnOpen]);

  async function save(changes: DateChanges, pressed: Element | null) {
    const sent = fields.filter((field) => field in changes);
    const typedAtPress = typed;
    setAnnouncement('');
    setProblem(null);
    // What is above can grow or shrink by a line.
    hold();
    const worked = await onSave(changes, setProblem);
    refocus(inputs.current[sent[0]!] ?? null, pressed);
    if (!worked) return;

    setTyped((now) => {
      const left = { ...now };
      for (const field of fields) {
        if (now[field] === typedAtPress[field] && (field in changes || now[field] === '')) delete left[field];
      }
      return left;
    });
    const what = sent.length > 1 ? 'Dates' : DATE_WORDS[sent[0]!].name;
    setAnnouncement(`${what} ${changes[sent[0]!] ? 'saved' : 'cleared'}`);
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (unavailable) return;
          const changes = Object.fromEntries(changed.map((field) => [field, typed[field]!]));
          void save(changes, (event.nativeEvent as SubmitEvent).submitter);
        }}
      >
        <Flex direction="column" gap="3" align="start">
          <Flex gap="3" wrap="wrap" width="100%">
            {fields.map((field) => (
              <Flex key={field} direction="column" gap="2" role="group" aria-label={DATE_WORDS[field].name} style={{ flex: '1 1 10rem' }}>
                <Field label={DATE_WORDS[field].label}>
                  <TextField.Root
                    ref={(input) => void (inputs.current[field] = input)}
                    size="3"
                    type="date"
                    value={typed[field] ?? saved(field)}
                    onChange={(event) => {
                      setTyped({ ...typed, [field]: event.target.value });
                      setAnnouncement('');
                      setProblem(null);
                    }}
                  />
                </Field>
                {/* Hidden, not removed, so that nothing below moves when a date comes or goes. */}
                <Button
                  type="button"
                  size="3"
                  variant="soft"
                  color="gray"
                  aria-disabled={busy}
                  data-disabled={busy || undefined}
                  style={{ alignSelf: 'flex-start', visibility: saved(field) ? undefined : 'hidden' }}
                  onClick={(event) => {
                    if (busy) return;
                    focusClicked(event);
                    void save({ [field]: null }, event.currentTarget);
                  }}
                >
                  I don’t remember
                </Button>
              </Flex>
            ))}
          </Flex>
          <Flex ref={saveRow} gap="3" wrap="wrap">
            {/* Not `disabled`, which would drop the focus of whoever just pressed it. */}
            <Button type="submit" size="3" aria-disabled={unavailable} data-disabled={unavailable || undefined} onClick={focusClicked}>
              {fields.length > 1 ? 'Save dates' : 'Save date'}
            </Button>
            {children}
          </Flex>
        </Flex>
      </form>
      <Confirmation>{announcement}</Confirmation>
      {problem && <Alert>{problem}</Alert>}
    </>
  );
}
