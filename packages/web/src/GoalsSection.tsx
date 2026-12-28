import type { ApolloCache } from '@apollo/client';
import { useQuery } from '@apollo/client/react';
import { Button, Flex, Strong, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { focusBelowHeader } from './focus.ts';
import { parseTarget, TARGET_RULE } from './goalTarget.ts';
import { type GoalSummary, REMOVE_GOAL, SET_GOAL, SETTINGS_GOALS, type SettingsGoalsData } from './queries.ts';
import Question from './Question.tsx';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { type Edit, useEdit } from './useEdit.ts';

// The API's limits on a goal's year (packages/core/src/goals.ts).
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

type Reader = SettingsGoalsData['family']['profiles'][number];

const books = (count: number) => `${count} ${count === 1 ? 'book' : 'books'}`;

const goalKey = ({ id, goal }: Reader, year: number | null) => `${id}-${year}-${goal?.target ?? 'none'}`;

function GoalForm({ profileId, name, year, goal, edit, busy, onSaving, children }: {
  profileId: string;
  name: string;
  year: number;
  goal: GoalSummary | null;
  edit: Edit;
  busy: boolean;
  onSaving: () => void;
  children: ReactNode;
}) {
  const [text, setText] = useState(goal ? String(goal.target) : '');
  const [problem, setProblem] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const target = parseTarget(text);
    if (target === null) return setProblem(TARGET_RULE);
    setProblem(null);
    onSaving();
    await edit({
      mutation: SET_GOAL,
      variables: { profileId, year, target },
      refetchQueries: [SETTINGS_GOALS],
    });
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <Flex gap="3" align="end" wrap="wrap">
        <div style={{ flex: '1 1 10rem' }}>
          <Field label={`Books to read in ${year} for ${name}`}>
            <TextField.Root size="3" value={text} inputMode="numeric" onChange={(event) => setText(event.target.value)} />
          </Field>
        </div>
        <Button type="submit" size="3" disabled={busy}>
          Set goal for {name}
        </Button>
        {children}
      </Flex>
      {problem && (
        <div style={{ marginTop: 'var(--space-2)' }}>
          <Alert>{problem}</Alert>
        </div>
      )}
    </form>
  );
}

function Goal({ reader, year, edit, busy, asking, problem, onAsk, onKeep, onRemove, onSaving, lineRef, removeRef }: {
  reader: Reader;
  year: number;
  edit: Edit;
  busy: boolean;
  asking: boolean;
  problem: string | null;
  onAsk: () => void;
  onKeep: () => void;
  onRemove: () => void;
  onSaving: () => void;
  lineRef: Ref<HTMLDivElement>;
  removeRef: Ref<HTMLButtonElement>;
}) {
  const { id, name, goal } = reader;
  return (
    <li>
      <Flex direction="column" gap="2">
        <Text ref={lineRef} as="div" size="4" className="below-header" tabIndex={-1}>
          <Strong>{name}</Strong>: {goal ? `${goal.booksRead} of ${books(goal.target)} read` : 'no goal'}
        </Text>
        {/* Reset the box when the saved goal (or the year) changes. */}
        <GoalForm
          key={goalKey(reader, year)}
          profileId={id}
          name={name}
          year={year}
          goal={goal}
          edit={edit}
          busy={busy}
          onSaving={onSaving}
        >
          {/* Stays while asking, or "Set goal" would slide under a second press. */}
          {goal && (
            // Not `disabled`, which would drop the focus while another change is on its way.
            <Button
              ref={removeRef}
              type="button"
              size="3"
              variant="soft"
              color="gray"
              aria-expanded={asking}
              aria-disabled={busy}
              data-disabled={busy || undefined}
              onClick={() => !busy && (asking ? onKeep() : onAsk())}
            >
              Remove goal for {name}
            </Button>
          )}
        </GoalForm>
        {goal && asking && (
          <Question
            question={`Remove ${name}’s goal of ${books(goal.target)} for ${year}?`}
            yes={`Yes, remove ${name}’s goal`}
            no={`Keep ${name}’s goal`}
            busy={busy}
            onYes={onRemove}
            onNo={onKeep}
          />
        )}
        {problem && <Alert>{problem}</Alert>}
      </Flex>
    </li>
  );
}

/** Each reader's reading goal for one year at a time: set it, change it, or take it away. */
export default function GoalsSection() {
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const { data, error, refetch } = useQuery<SettingsGoalsData>(SETTINGS_GOALS, {
    variables: { year: pickedYear },
    fetchPolicy: 'cache-and-network',
  });
  const { edit, busy, error: editError } = useEdit();
  const year = pickedYear ?? (data ? Number(data.family.today.slice(0, 4)) : null);

  const [asking, setAsking] = useState<{ profileId: string; goalKey: string } | null>(null);
  // Kept here, so that it outlasts a question closed by the reload after a refusal.
  const [problem, setProblem] = useState<{ profileId: string; year: number; message: string } | null>(null);
  if (asking && !data?.family.profiles.some((reader) => goalKey(reader, year) === asking.goalKey)) setAsking(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const lines = useRef(new Map<string, HTMLDivElement | null>());
  const removeButtons = useRef(new Map<string, HTMLButtonElement | null>());
  const askedAbout = useRef<string | null>(null);
  const kept = useRef(false);

  // An effect, because what takes the focus is only there once the question has gone.
  useEffect(() => {
    const closed = askedAbout.current;
    askedAbout.current = asking?.profileId ?? null;
    if (asking || !closed) return;
    const target = kept.current ? removeButtons.current.get(closed) : lines.current.get(closed);
    kept.current = false;
    if (document.activeElement === document.body) focusBelowHeader(target ?? heading.current);
  }, [asking]);

  function ask(reader: Reader) {
    setProblem(null);
    setAsking({ profileId: reader.id, goalKey: goalKey(reader, year) });
  }

  function keep() {
    kept.current = true;
    setProblem(null);
    setAsking(null);
  }

  async function remove(profileId: string, goalYear: number) {
    setProblem(null);
    // The saved copy loses the goal at once, so it cannot be asked about again before the reload answers.
    const update = (cache: ApolloCache) =>
      cache.updateQuery<SettingsGoalsData>({ query: SETTINGS_GOALS, variables: { year: pickedYear } }, (saved) =>
        saved
          ? {
              family: {
                ...saved.family,
                profiles: saved.family.profiles.map((reader) => (reader.id === profileId ? { ...reader, goal: null } : reader)),
              },
            }
          : undefined,
      );
    await edit(
      { mutation: REMOVE_GOAL, variables: { profileId, year: goalYear }, update, refetchQueries: [SETTINGS_GOALS] },
      (message) => setProblem({ profileId, year: goalYear, message }),
    );
  }

  return (
    <Panel id="goals-heading" title="Reading goals" headingRef={heading}>
      <Flex align="center" gap="3" wrap="wrap">
        <Button type="button" variant="soft" disabled={year === null || year <= MIN_YEAR} onClick={() => setPickedYear(year! - 1)}>
          Earlier year
        </Button>
        <Text size="5">
          <Strong>{year}</Strong>
        </Text>
        <Button type="button" variant="soft" disabled={year === null || year >= MAX_YEAR} onClick={() => setPickedYear(year! + 1)}>
          Later year
        </Button>
      </Flex>
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      {!error && !data && <Loading />}
      {data && year !== null && (
        <ul className="card-list divided-list">
          {data.family.profiles.map((reader) => (
            <Goal
              key={reader.id}
              reader={reader}
              year={year}
              edit={edit}
              busy={busy}
              asking={asking?.profileId === reader.id}
              problem={problem?.profileId === reader.id && problem.year === year ? problem.message : null}
              onAsk={() => ask(reader)}
              onKeep={keep}
              onRemove={() => void remove(reader.id, year)}
              onSaving={() => setProblem(null)}
              lineRef={(line) => void lines.current.set(reader.id, line)}
              removeRef={(button) => void removeButtons.current.set(reader.id, button)}
            />
          ))}
        </ul>
      )}
      {editError && <Alert>{editError}</Alert>}
    </Panel>
  );
}
