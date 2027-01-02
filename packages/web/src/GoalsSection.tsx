import type { ApolloCache } from '@apollo/client';
import { useQuery } from '@apollo/client/react';
import { MAX_GOAL_YEAR, MIN_GOAL_YEAR } from '@gnl-books/limits';
import { Button, Flex, Strong, Text, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { focusBelowHeader } from './focus.ts';
import type { GoalSummary } from './GoalProgress.tsx';
import { parseTarget, TARGET_RULE } from './goalTarget.ts';
import {
  RemoveGoalDocument,
  SetGoalDocument,
  SettingsGoalsDocument,
  type SettingsGoalsQuery,
} from './queries.generated.ts';
import Question from './Question.tsx';
import { Alert, ErrorAlert, Field, FocusKeepingButton, Loading, Panel } from './ui.tsx';
import { type Edit, useEdit } from './useEdit.ts';
import { useFocusAfterQuestion } from './useFocusAfterQuestion.ts';
import { useFocusWhenFewer } from './useFocusWhenFewer.ts';

type Reader = SettingsGoalsQuery['family']['profiles'][number];

const books = (count: number) => `${count} ${count === 1 ? 'book' : 'books'}`;

const goalKey = ({ id, goal }: Reader, year: number | null) => `${id}-${year}-${goal?.target ?? 'none'}`;

function GoalForm({
  profileId,
  name,
  year,
  goal,
  edit,
  busy,
  onSaving,
  children,
}: {
  profileId: string;
  name: string;
  year: number;
  goal: GoalSummary | null;
  edit: Edit;
  busy: boolean;
  onSaving: () => void;
  children: ReactNode;
}) {
  const savedText = goal ? String(goal.target) : '';
  const [text, setText] = useState(savedText);
  const [problem, setProblem] = useState<string | null>(null);
  const changed = text.trim() === '' ? goal !== null : parseTarget(text) !== goal?.target;

  // Reset in place: a new `key` would rebuild the form and drop the focus inside it.
  const [resetFor, setResetFor] = useState({ year, savedText });
  if (resetFor.year !== year || resetFor.savedText !== savedText) {
    setResetFor({ year, savedText });
    setText(savedText);
    setProblem(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const target = parseTarget(text);
    if (target === null) return setProblem(TARGET_RULE);
    setProblem(null);
    onSaving();
    await edit({
      mutation: SetGoalDocument,
      variables: { profileId, year, target },
      refetchQueries: [SettingsGoalsDocument],
    });
  }

  return (
    <form onSubmit={(event) => void save(event)}>
      <Flex gap="3" align="end" wrap="wrap">
        <div style={{ flex: '1 1 10rem' }}>
          <Field
            label={
              <>
                Books to read in {year} <VisuallyHidden>for {name}</VisuallyHidden>
              </>
            }
          >
            <TextField.Root
              size="3"
              value={text}
              inputMode="numeric"
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
        </div>
        <FocusKeepingButton
          type="submit"
          size="3"
          variant={changed ? 'solid' : 'soft'}
          highContrast={!changed}
          unavailable={busy}
        >
          Set goal <VisuallyHidden>for {name}</VisuallyHidden>
        </FocusKeepingButton>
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

function Goal({
  reader,
  year,
  edit,
  busy,
  problem,
  onClearProblem,
  onRemove,
}: {
  reader: Reader;
  year: number;
  edit: Edit;
  busy: boolean;
  problem: string | null;
  onClearProblem: () => void;
  onRemove: () => void;
}) {
  const { id, name, goal } = reader;
  const [askedAbout, setAskedAbout] = useState<string | null>(null);
  if (askedAbout && askedAbout !== goalKey(reader, year)) setAskedAbout(null);
  const asking = askedAbout !== null;
  const line = useRef<HTMLDivElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  useFocusAfterQuestion(asking, () => line.current);

  function ask() {
    onClearProblem();
    setAskedAbout(goalKey(reader, year));
  }

  function keep() {
    focusBelowHeader(removeButton.current);
    onClearProblem();
    setAskedAbout(null);
  }

  return (
    <li>
      <Flex direction="column" gap="2">
        <Text ref={line} as="div" size="4" className="below-header" tabIndex={-1}>
          <Strong>{name}</Strong>: {goal ? `${goal.booksRead} of ${books(goal.target)} read` : 'no goal'}
        </Text>
        <GoalForm profileId={id} name={name} year={year} goal={goal} edit={edit} busy={busy} onSaving={onClearProblem}>
          {/* Stays while asking, or "Set goal" would slide under a second press. */}
          {goal ? (
            <FocusKeepingButton
              ref={removeButton}
              type="button"
              size="3"
              variant="soft"
              color="gray"
              aria-expanded={asking}
              unavailable={busy}
              onClick={() => (asking ? keep() : ask())}
            >
              Remove goal <VisuallyHidden>for {name}</VisuallyHidden>
            </FocusKeepingButton>
          ) : (
            // Holds the button's room, so that the boxes line up from one reader to the next.
            <Button asChild size="3" variant="soft" color="gray">
              <span className="remove-goal-room" aria-hidden="true">
                Remove goal
              </span>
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
            onNo={keep}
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
  const { data, error, refetch } = useQuery(SettingsGoalsDocument, {
    variables: { year: pickedYear },
    fetchPolicy: 'cache-and-network',
  });
  const { edit, busy, error: editError } = useEdit();
  const year = pickedYear ?? (data ? Number(data.family.today.slice(0, 4)) : null);

  // Kept here, so that it outlasts the rows, which go while another year loads.
  const [problems, setProblems] = useState<Record<string, { year: number; message: string } | undefined>>({});
  const setProblemOf = (profileId: string, problem?: { year: number; message: string }) =>
    setProblems((all) => ({ ...all, [profileId]: problem }));

  const heading = useRef<HTMLHeadingElement>(null);
  useFocusWhenFewer(data?.family.profiles.length, () => heading.current);

  async function remove(profileId: string, goalYear: number) {
    setProblemOf(profileId);
    // The saved copy loses the goal at once, so it cannot be asked about again before the reload answers.
    const update = (cache: ApolloCache) =>
      cache.updateQuery({ query: SettingsGoalsDocument, variables: { year: pickedYear } }, (saved) =>
        saved
          ? {
              family: {
                ...saved.family,
                profiles: saved.family.profiles.map((reader) =>
                  reader.id === profileId ? { ...reader, goal: null } : reader,
                ),
              },
            }
          : undefined,
      );
    await edit(
      {
        mutation: RemoveGoalDocument,
        variables: { profileId, year: goalYear },
        update,
        refetchQueries: [SettingsGoalsDocument],
      },
      (message) => setProblemOf(profileId, { year: goalYear, message }),
    );
  }

  return (
    <Panel id="goals-heading" title="Reading goals" headingRef={heading}>
      <Flex align="center" gap="3" wrap="wrap">
        <Button
          type="button"
          variant="soft"
          highContrast
          disabled={year === null || year <= MIN_GOAL_YEAR}
          onClick={() => setPickedYear(year! - 1)}
        >
          Earlier year
        </Button>
        <Text size="5">
          <Strong>{year}</Strong>
        </Text>
        <Button
          type="button"
          variant="soft"
          highContrast
          disabled={year === null || year >= MAX_GOAL_YEAR}
          onClick={() => setPickedYear(year! + 1)}
        >
          Later year
        </Button>
      </Flex>
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      {!error && !data && <Loading />}
      {data && year !== null && (
        <ul className="card-list divided-list">
          {data.family.profiles.map((reader) => {
            const problem = problems[reader.id];
            return (
              <Goal
                key={reader.id}
                reader={reader}
                year={year}
                edit={edit}
                busy={busy}
                problem={problem?.year === year ? problem.message : null}
                onClearProblem={() => setProblemOf(reader.id)}
                onRemove={() => void remove(reader.id, year)}
              />
            );
          })}
        </ul>
      )}
      {editError && <Alert>{editError}</Alert>}
    </Panel>
  );
}
