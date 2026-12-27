import { Button, Flex, Text, VisuallyHidden } from '@radix-ui/themes';
import { type Ref, useEffect, useRef, useState } from 'react';
import DatesForm, { type DateChanges } from './DatesForm.tsx';
import type { FinishAnswer, FinishChoice } from './finishAnswer.ts';
import FinishQuestion from './FinishQuestion.tsx';
import { focusBelowHeader } from './focus.ts';
import { formatDate, timesRead } from './format.ts';
import { ADD_READ, type BookPageEntry, type Read, REMOVE_READ, SET_READ_DATES } from './queries.ts';
import { Alert, Confirmation, Panel } from './ui.tsx';
import { dropCachedGoals, type Edit } from './useEdit.ts';
import { useHeldPosition } from './useHeldPosition.ts';

/** The line that stands for every read with no date, which cannot be told apart. */
const UNDATED = 'undated';

const hasDate = (read: Read) => Boolean(read.dateStarted || read.dateRead);

function readText({ dateStarted, dateRead }: Read): string {
  const started = dateStarted && `Started ${formatDate(dateStarted)}`;
  const finished = dateRead && `Finished ${formatDate(dateRead)}`;
  return [started, finished].filter(Boolean).join(' · ') || 'Date not known';
}

function readName({ dateStarted, dateRead }: Read): string {
  if (dateRead) return `the read finished ${formatDate(dateRead)}`;
  return dateStarted ? `the read started ${formatDate(dateStarted)}` : 'the read with no date';
}

function splitReads(reads: Read[], editing: { id: string; order: string[] } | null) {
  const ordered = editing ? [...reads].sort((a, b) => editing.order.indexOf(a.id) - editing.order.indexOf(b.id)) : reads;
  const ownLine = (read: Read) => hasDate(read) || read.id === editing?.id;
  return { lines: ordered.filter(ownLine), undated: ordered.filter((read) => !ownLine(read)) };
}

function undatedText(undated: number, alone: boolean): string {
  const dates = undated === 1 ? 'date' : 'dates';
  if (!alone) return `${undated} more, ${dates} not known`;
  return undated === 1 ? 'Date not known' : 'Dates not known';
}

function RemoveQuestion({ question, unavailable, onRemove, onKeep }: {
  question: string;
  unavailable: boolean;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const removeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => focusBelowHeader(removeButton.current), []);
  return (
    <Flex direction="column" gap="2">
      <Text size="3" role="status">
        {question}
      </Text>
      <Flex gap="2">
        {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
        <Button
          ref={removeButton}
          type="button"
          size="3"
          className="below-header"
          aria-disabled={unavailable}
          data-disabled={unavailable || undefined}
          onClick={() => !unavailable && onRemove()}
        >
          Remove it
        </Button>
        <Button type="button" size="3" variant="soft" color="gray" onClick={onKeep}>
          Keep it
        </Button>
      </Flex>
    </Flex>
  );
}

export default function ReadsPanel({ entry, profileId, edit, busy, answered, listRef, onReadsChanging, onPanelGone }: {
  entry: BookPageEntry;
  profileId: string;
  edit: Edit;
  busy: boolean;
  answered: boolean;
  listRef: Ref<HTMLUListElement>;
  /** Called as a change reaches the cache, before the page is drawn again. */
  onReadsChanging: () => void;
  onPanelGone: () => void;
}) {
  const [editing, setEditing] = useState<{ id: string; order: string[] } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [sendingRemoval, setSendingRemoval] = useState(false);
  const [asking, setAsking] = useState(false);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('pick-a-date');
  const [problem, setProblem] = useState<{ line: string; message: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // An object, so that asking for the same button again is still a change.
  const [focusRequest, setFocusRequest] = useState<{ button: string } | null>(null);
  const setFocusNext = (button: string) => setFocusRequest({ button });
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const { row: addRow, hold } = useHeldPosition<HTMLDivElement>(!busy);

  const { reads } = entry;
  const onRead = entry.shelf === 'READ';
  const shown = onRead || reads.length > 0;
  const listed = !onRead || reads.length > 1;
  const { lines, undated } = splitReads(reads, editing);

  // A refused removal can take its own line with it, and its message still has to show.
  const problemLines = listed ? [...lines.map(({ id }) => id), ...(undated.length > 0 ? [UNDATED] : [])] : [];
  const problemAt = problem && (problemLines.includes(problem.line) ? problem.line : 'add');

  // What was asked about the reads as they were must not be answered about others.
  const readsNow = JSON.stringify(reads);
  const [readsBefore, setReadsBefore] = useState(readsNow);
  if (readsNow !== readsBefore) {
    setReadsBefore(readsNow);
    // A refused removal reloads the reads, and its question stays to ask about them as they are.
    if (removing && !sendingRemoval) {
      setRemoving(null);
      setFocusNext('add');
    }
  }

  // An effect, because the button to focus is only there once React has rendered.
  useEffect(() => {
    if (!focusRequest) return;
    // `useHeldPosition` may have put focus on its row already.
    const lost = document.activeElement === document.body || document.activeElement === addRow.current;
    if (lost) focusBelowHeader(buttons.current.get(focusRequest.button) ?? buttons.current.get('add') ?? null);
  }, [focusRequest]);

  const buttonRef = (name: string) => (button: HTMLButtonElement | null) => void buttons.current.set(name, button);
  const reportAt = (line: string) => (message: string) => setProblem({ line, message });
  const update = (cache: Parameters<ReturnType<typeof dropCachedGoals>>[0]) => {
    dropCachedGoals(profileId)(cache);
    onReadsChanging();
  };

  function startOver() {
    setProblem(null);
    setAnnouncement('');
    setRemoving(null);
    setEditing(null);
    setAsking(false);
  }

  async function add(answer: FinishAnswer) {
    startOver();
    setFirstChoice(answer.choice);
    setAsking(false);
    setFocusNext('add');
    const count = reads.length + 1;
    hold();
    const variables = { shelfEntryId: entry.id, ...(answer.choice === 'pick-a-date' && { dateRead: answer.dateRead }) };
    if (await edit({ mutation: ADD_READ, variables, update }, reportAt('add'))) setAnnouncement(timesRead(count));
  }

  async function remove(line: string, read: Read) {
    setProblem(null);
    const left = reads.length - 1;
    // With no read left off Read, the panel goes, and there is nothing here to hold.
    const panelStays = onRead || left > 0;
    if (panelStays) hold();
    const seenDates = { dateStarted: read.dateStarted, dateRead: read.dateRead };
    const change = { mutation: REMOVE_READ, variables: { readId: read.id, seenDates }, update };
    setSendingRemoval(true);
    const removed = await edit(change, reportAt(line));
    setSendingRemoval(false);
    if (!removed) return setFocusNext(`remove-${line}`);

    setRemoving(null);
    setAnnouncement(left > 0 ? `Read removed. ${timesRead(left)}` : 'Read removed');
    if (panelStays) setFocusNext('add');
    else onPanelGone();
  }

  function save(readId: string, changes: DateChanges, reportFailure: (message: string) => void) {
    return edit(
      {
        mutation: SET_READ_DATES,
        variables: { readId, ...changes },
        ...('dateRead' in changes && { update }),
      },
      reportFailure,
    );
  }

  function correct(read: Read) {
    startOver();
    setEditing({ id: read.id, order: reads.map(({ id }) => id) });
  }

  function stopCorrecting(read: Read) {
    setEditing(null);
    setFocusNext(`change-${hasDate(read) ? read.id : UNDATED}`);
  }

  function keep(line: string) {
    setRemoving(null);
    setProblem(null);
    setFocusNext(`remove-${line}`);
  }

  function actions(line: string, read: Read, changeLabel: string, removeLabel: string, named?: string) {
    if (removing === line) {
      const name = line === UNDATED && undated.length > 1 ? 'one of the reads with no date' : readName(read);
      return <RemoveQuestion question={`Remove ${name}?`} unavailable={busy || !answered} onRemove={() => void remove(line, read)} onKeep={() => keep(line)} />;
    }
    return (
      <Flex gap="2" wrap="wrap">
        <Button
          ref={buttonRef(`change-${line}`)}
          type="button"
          variant="soft"
          className="below-header"
          aria-label={named && `${changeLabel} of ${named}`}
          onClick={() => correct(read)}
        >
          {changeLabel}
        </Button>
        <Button
          ref={buttonRef(`remove-${line}`)}
          type="button"
          variant="soft"
          color="gray"
          className="below-header"
          aria-label={named && `${removeLabel} ${named}`}
          onClick={() => {
            startOver();
            setRemoving(line);
          }}
        >
          {removeLabel}
        </Button>
      </Flex>
    );
  }

  return (
    <>
      {shown && (
        <Panel id="reads-heading" title={onRead && reads.length > 1 ? timesRead(reads.length) : 'Earlier reads'}>
          {listed && (
            <ul ref={listRef} className="card-list below-header" aria-labelledby="reads-heading" tabIndex={-1}>
              {lines.map((read) => (
                <li key={read.id}>
                  <Flex direction="column" gap="2">
                    <Text size="3">{readText(read)}</Text>
                    {editing?.id === read.id ? (
                      <DatesForm
                        fields={['dateStarted', 'dateRead']}
                        savedDates={read}
                        busy={busy}
                        focusOnOpen="dateRead"
                        onSave={(changes, reportFailure) => save(read.id, changes, reportFailure)}
                      >
                        <Button type="button" size="3" variant="soft" color="gray" onClick={() => stopCorrecting(read)}>
                          Done
                        </Button>
                      </DatesForm>
                    ) : (
                      actions(read.id, read, 'Change dates', 'Remove', readName(read))
                    )}
                    {problemAt === read.id && <Alert>{problem!.message}</Alert>}
                  </Flex>
                </li>
              ))}
              {undated.length > 0 && (
                <li>
                  <Flex direction="column" gap="2">
                    <Text size="3">{undatedText(undated.length, lines.length === 0)}</Text>
                    {actions(UNDATED, undated[0]!, 'Add a date', 'Remove one')}
                    {problemAt === UNDATED && <Alert>{problem!.message}</Alert>}
                  </Flex>
                </li>
              )}
            </ul>
          )}
          <Flex ref={addRow} direction="column" gap="2" align="start">
            {asking ? (
              <FinishQuestion
                choices={['pick-a-date', 'a-while-ago']}
                firstChoice={firstChoice}
                disabled={busy}
                onAnswer={(answer) => void add(answer)}
                onCancel={() => {
                  setAsking(false);
                  setFocusNext('add');
                }}
              />
            ) : (
              // Not `disabled`, which would drop the focus while the read is added.
              <Button
                ref={buttonRef('add')}
                type="button"
                size="3"
                variant="soft"
                className="below-header"
                aria-disabled={busy}
                data-disabled={busy || undefined}
                onClick={() => {
                  if (busy) return;
                  startOver();
                  setAsking(true);
                }}
              >
                Add an earlier read
              </Button>
            )}
            {problemAt === 'add' && <Alert>{problem!.message}</Alert>}
          </Flex>
          <Confirmation reserved silent>
            {announcement}
          </Confirmation>
        </Panel>
      )}
      {!shown && <Confirmation silent>{announcement}</Confirmation>}
      {/* Outside the panel, which goes when its last read does. */}
      {(shown || announcement) && <VisuallyHidden role="status">{announcement}</VisuallyHidden>}
    </>
  );
}
