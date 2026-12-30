import { Button, Flex, Text, VisuallyHidden } from '@radix-ui/themes';
import { type Ref, useEffect, useRef, useState } from 'react';
import type { BookPageEntry, Read } from './bookPageEntry.ts';
import DatesForm, { type DateChanges } from './DatesForm.tsx';
import type { FinishAnswer, FinishChoice } from './finishAnswer.ts';
import FinishQuestion, { type RefusedDate } from './FinishQuestion.tsx';
import { focusBelowHeader } from './focus.ts';
import { formatDate, timesRead } from './format.ts';
import { dateRefusedAsFuture } from './partialDateEntry.ts';
import { AddReadDocument, RemoveReadDocument, SetReadDatesDocument } from './queries.generated.ts';
import Question from './Question.tsx';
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
  const ordered = editing
    ? [...reads].sort((a, b) => editing.order.indexOf(a.id) - editing.order.indexOf(b.id))
    : reads;
  const ownLine = (read: Read) => hasDate(read) || read.id === editing?.id;
  return { lines: ordered.filter(ownLine), undated: ordered.filter((read) => !ownLine(read)) };
}

function undatedText(undated: number, alone: boolean): string {
  const dates = undated === 1 ? 'date' : 'dates';
  if (!alone) return `${undated} more, ${dates} not known`;
  return undated === 1 ? 'Date not known' : 'Dates not known';
}

export default function ReadsPanel({
  entry,
  profileId,
  edit,
  busy,
  answered,
  listRef,
  onReadsChanging,
  onPanelGone,
}: {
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
  const [removing, setRemoving] = useState<string[]>([]);
  const [sendingRemoval, setSendingRemoval] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('pick-a-date');
  const [refused, setRefused] = useState<RefusedDate>();
  const [problem, setProblem] = useState<{ line: string; message: string } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  // An object, so that asking for the same button again is still a change.
  const [focusRequest, setFocusRequest] = useState<{ button: string } | null>(null);
  const setFocusNext = (button: string) => setFocusRequest({ button });
  const buttons = useRef(new Map<string, HTMLButtonElement | null>());
  const { row: addRow, hold, release } = useHeldPosition<HTMLDivElement>(!busy);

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
    const staying = removing.filter((line) => line === sendingRemoval);
    if (staying.length < removing.length) {
      setRemoving(staying);
      setFocusNext('add');
    }
  }

  // Or a form or a question would be back when the list is.
  if (!listed && (editing || removing.length > 0)) {
    setEditing(null);
    setRemoving([]);
  }

  // An effect, because the button to focus is only there once React has rendered.
  useEffect(() => {
    if (!focusRequest) return;
    // `useHeldPosition` may have put focus on its row already.
    const lost = document.activeElement === document.body || document.activeElement === addRow.current;
    if (lost) focusBelowHeader(buttons.current.get(focusRequest.button) ?? buttons.current.get('add') ?? null);
  }, [focusRequest, addRow]);

  const buttonRef = (name: string) => (button: HTMLButtonElement | null) => void buttons.current.set(name, button);
  const reportAt = (line: string) => (message: string) => setProblem({ line, message });
  const update = (cache: Parameters<ReturnType<typeof dropCachedGoals>>[0]) => {
    dropCachedGoals(profileId)(cache);
    onReadsChanging();
  };

  function startOver() {
    setProblem(null);
    setAnnouncement('');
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
    const report = (message: string) => reportAddFailure(answer, message);
    if (await edit({ mutation: AddReadDocument, variables, update }, report)) setAnnouncement(timesRead(count));
  }

  function reportAddFailure(answer: FinishAnswer, message: string) {
    if (answer.choice !== 'pick-a-date' || !dateRefusedAsFuture(message)) return reportAt('add')(message);
    const parked = [document.body, addRow.current, buttons.current.get('add')];
    const takeFocus = parked.includes(document.activeElement as HTMLElement);
    // Or the row stays put, with the reopened question off the screen.
    if (takeFocus) release();
    setRefused({ dateRead: answer.dateRead, message, takeFocus });
    setAsking(true);
  }

  const stopAsking = (line: string) => setRemoving((lines) => lines.filter((asked) => asked !== line));

  // A refusal further up stays: taking it away would move the button that was pressed.
  function clearProblemFrom(line: string) {
    if (problemAt === line || problemAt === 'add') setProblem(null);
  }

  async function remove(line: string, read: Read) {
    clearProblemFrom(line);
    const left = reads.length - 1;
    // With no read left off Read, the panel goes, and there is nothing here to hold.
    const panelStays = onRead || left > 0;
    if (panelStays) hold();
    const seenDates = { dateStarted: read.dateStarted, dateRead: read.dateRead };
    const change = { mutation: RemoveReadDocument, variables: { readId: read.id, seenDates }, update };
    setSendingRemoval(line);
    const removed = await edit(change, reportAt(line));
    setSendingRemoval(null);
    if (!removed) return setFocusNext(`remove-${line}`);

    // Any refusal still up would read as if this removal had failed.
    setProblem(null);
    stopAsking(line);
    setAnnouncement(left > 0 ? `Read removed. ${timesRead(left)}` : 'Read removed');
    if (panelStays) setFocusNext('add');
    else onPanelGone();
  }

  function save(readId: string, changes: DateChanges, reportFailure: (message: string) => void) {
    return edit(
      {
        mutation: SetReadDatesDocument,
        variables: { readId, ...changes },
        ...('dateRead' in changes && { update }),
      },
      reportFailure,
    );
  }

  function correct(line: string, read: Read) {
    startOver();
    stopAsking(line);
    setEditing({ id: read.id, order: reads.map(({ id }) => id) });
  }

  function stopCorrecting(read: Read) {
    setEditing(null);
    setFocusNext(`change-${hasDate(read) ? read.id : UNDATED}`);
  }

  function keep(line: string) {
    stopAsking(line);
    clearProblemFrom(line);
    setFocusNext(`remove-${line}`);
  }

  function actions(line: string, read: Read, changeLabel: string, removeLabel: string, named?: string) {
    const asked = removing.includes(line);
    const name = line === UNDATED && undated.length > 1 ? 'one of the reads with no date' : readName(read);
    return (
      <>
        <Flex gap="2" wrap="wrap">
          <Button
            ref={buttonRef(`change-${line}`)}
            type="button"
            variant="soft"
            className="below-header"
            aria-label={named && `${changeLabel} of ${named}`}
            onClick={() => correct(line, read)}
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
            aria-expanded={asked}
            onClick={() => {
              if (asked) return keep(line);
              // Not `startOver`: closing a form above would move this button.
              clearProblemFrom(line);
              setAnnouncement('');
              setAsking(false);
              setRemoving((lines) => [...lines, line]);
            }}
          >
            {removeLabel}
          </Button>
        </Flex>
        {asked && (
          <Question
            question={`Remove ${name}?`}
            yes="Remove it"
            no="Keep it"
            yesUnavailable={busy || !answered}
            onYes={() => void remove(line, read)}
            onNo={() => keep(line)}
          />
        )}
      </>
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
                refused={refused}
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
                  setRefused(undefined);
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
