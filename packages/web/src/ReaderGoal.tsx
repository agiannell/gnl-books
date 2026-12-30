import { useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Text, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, useState } from 'react';
import { focusWithoutScrolling } from './focus.ts';
import GoalProgress, { type GoalSummary } from './GoalProgress.tsx';
import { parseTarget, TARGET_RULE } from './goalTarget.ts';
import { LastYearGoalDocument, ProfilePageDocument, SetGoalDocument } from './queries.generated.ts';
import { Alert, Field, FocusKeepingButton } from './ui.tsx';
import { useEdit } from './useEdit.ts';

const books = (count: number) => `${count} ${count === 1 ? 'book' : 'books'}`;

function lastYearSummary({ year, target, booksRead }: GoalSummary): string {
  if (booksRead >= target)
    return `You read ${books(booksRead)} in ${year} and reached your goal of ${target}. Well done!`;
  if (booksRead > 0) return `You read ${books(booksRead)} toward your goal of ${target} in ${year}. Every book counts!`;
  return `You set a goal of ${books(target)} in ${year}. This year is a fresh start!`;
}

type FormToggle = {
  openButtonRef?: typeof focusWithoutScrolling;
  onOpen: () => void;
  onClose: (announcement: string) => void;
};

function GoalForm({
  profileId,
  year,
  currentTarget,
  onClose,
}: {
  profileId: string;
  year: number;
  currentTarget?: number;
  onClose: FormToggle['onClose'];
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const text = typed ?? (currentTarget ? String(currentTarget) : '');
  const [problem, setProblem] = useState<string | null>(null);
  const { edit, busy, error } = useEdit();

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const target = parseTarget(text);
    if (target === null) return setProblem(TARGET_RULE);
    setProblem(null);
    const saved = await edit({
      mutation: SetGoalDocument,
      variables: { profileId, year, target },
      update: (cache, result) => {
        const { setGoal } = result.data!;
        cache.updateQuery({ query: ProfilePageDocument, variables: { id: profileId } }, (page) =>
          page?.profile ? { ...page, profile: { ...page.profile, goal: setGoal } } : undefined,
        );
      },
    });
    if (saved) onClose(`Goal saved: ${books(target)} in ${year}.`);
  }

  const shownProblem = problem ?? error;
  return (
    <form onSubmit={(event) => void save(event)}>
      <Flex direction="column" gap="2">
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 10rem' }}>
            <Field label={`Books to read in ${year}`}>
              <TextField.Root
                autoFocus
                size="3"
                value={text}
                inputMode="numeric"
                onChange={(event) => setTyped(event.target.value)}
              />
            </Field>
          </div>
          <FocusKeepingButton type="submit" size="3" unavailable={busy}>
            Save goal
          </FocusKeepingButton>
          <FocusKeepingButton
            type="button"
            size="3"
            variant="soft"
            color="gray"
            unavailable={busy}
            onClick={() => onClose('')}
          >
            Cancel
          </FocusKeepingButton>
        </Flex>
        {shownProblem && <Alert>{shownProblem}</Alert>}
      </Flex>
    </form>
  );
}

function CurrentGoal({
  profileId,
  goal,
  openButtonRef,
  onOpen,
  onClose,
}: FormToggle & {
  profileId: string;
  goal: GoalSummary;
}) {
  const [editing, setEditing] = useState(false);

  function open() {
    onOpen();
    setEditing(true);
  }

  function close(announcement: string) {
    setEditing(false);
    onClose(announcement);
  }

  return (
    <GoalProgress goal={goal}>
      {editing ? (
        <GoalForm profileId={profileId} year={goal.year} currentTarget={goal.target} onClose={close} />
      ) : (
        <Flex>
          <Button ref={openButtonRef} type="button" variant="ghost" highContrast onClick={open}>
            Change goal
          </Button>
        </Flex>
      )}
    </GoalProgress>
  );
}

function GoalInvitation({
  profileId,
  year,
  openButtonRef,
  onOpen,
  onClose,
}: FormToggle & {
  profileId: string;
  year: number;
}) {
  const [open, setOpen] = useState(false);
  const { data, loading } = useQuery(LastYearGoalDocument, {
    variables: { id: profileId, year: year - 1 },
    fetchPolicy: 'network-only',
  });

  function openForm() {
    onOpen();
    setOpen(true);
  }

  function closeForm(announcement: string) {
    setOpen(false);
    onClose(announcement);
  }

  if (loading) return null;
  const lastYear = data?.profile?.goal;
  return (
    <Card size="3">
      <Flex direction="column" gap="2" align="start">
        {lastYear && <Text>{lastYearSummary(lastYear)}</Text>}
        <Text size="4" weight="bold">
          How many books would you like to read in {year}?
        </Text>
        {open ? (
          <GoalForm profileId={profileId} year={year} onClose={closeForm} />
        ) : (
          <Button ref={openButtonRef} type="button" onClick={openForm}>
            Set a goal
          </Button>
        )}
      </Flex>
    </Card>
  );
}

export default function ReaderGoal({
  profileId,
  goal,
  today,
}: {
  profileId: string;
  goal: GoalSummary | null;
  today: string;
}) {
  const [formClosed, setFormClosed] = useState(false);
  const [announcement, setAnnouncement] = useState('');

  const formToggle: FormToggle = {
    openButtonRef: formClosed ? focusWithoutScrolling : undefined,
    // Emptied so that saving the same goal again is announced again.
    onOpen: () => setAnnouncement(''),
    onClose: (saved) => {
      setAnnouncement(saved);
      setFormClosed(true);
    },
  };

  const [year, month] = today.split('-').map(Number) as [number, number];
  return (
    <>
      {goal ? (
        <CurrentGoal profileId={profileId} goal={goal} {...formToggle} />
      ) : (
        month !== 12 && <GoalInvitation profileId={profileId} year={year} {...formToggle} />
      )}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
    </>
  );
}
