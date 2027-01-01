import type { ApolloCache } from '@apollo/client';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { MAX_PERCENT, MAX_RATING, MAX_REVIEW_CHARACTERS } from '@gnl-books/limits';
import { Button, Flex, Grid, Strong, Text, TextArea, TextField } from '@radix-ui/themes';
import { type FocusEvent, type FormEvent, type Ref, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate, useParams } from 'react-router';
import BackLink from './BackLink.tsx';
import BookNotFound from './BookNotFound.tsx';
import type { BookPageEntry } from './bookPageEntry.ts';
import Cover from './Cover.tsx';
import DatesForm, { type DateChanges } from './DatesForm.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion, { type RefusedDate } from './FinishQuestion.tsx';
import {
  focusBelowHeader,
  focusClicked,
  focusProblem,
  focusWithoutScrolling,
  refocus,
  showWholeAfterTab,
} from './focus.ts';
import { formatDate, seriesLabel, timesRead } from './format.ts';
import { makeMove, type MoveState } from './moveMade.ts';
import NotFound from './NotFound.tsx';
import PageHeading from './PageHeading.tsx';
import PageProgress from './PageProgress.tsx';
import PartialDateField from './PartialDateField.tsx';
import { dateRefusedAsFuture, dayMissing, entryDate, entryFor } from './partialDateEntry.ts';
import ProgressHistory from './ProgressHistory.tsx';
import Question from './Question.tsx';
import { StartButton, StopReadingAgain } from './ReadingButtons.tsx';
import ReadsPanel from './ReadsPanel.tsx';
import RemoveFromShelf from './RemoveFromShelf.tsx';
import {
  AddToShelfDocument,
  BookPageDocument,
  FinishBookDocument,
  LogProgressDocument,
  RateBookDocument,
  ReadAgainDocument,
  ReviewBookDocument,
  SetReadDatesDocument,
  SetReadingDatesDocument,
  StopReadingAgainDocument,
} from './queries.generated.ts';
import { idOfShelvedBook } from './shelvedBook.ts';
import { keptOnReadNotice, moveQuestion, seenRead, SHELF_NAMES, type ShelfName } from './shelfMoves.ts';
import StarButtons from './StarButtons.tsx';
import { type InTurn, turnsFor } from './turns.ts';
import { Alert, Confirmation, ErrorAlert, Field, FocusKeepingButton, Loading, Panel } from './ui.tsx';
import UndoLine from './UndoLine.tsx';
import { useAnswered } from './useAnswered.ts';
import YearAndPages from './YearAndPages.tsx';
import { type SavedEntry, useCelebration } from './useCelebration.ts';
import { dropCachedGoals, type Edit, useEdit, useSave } from './useEdit.ts';
import { useFocusAfterQuestion } from './useFocusAfterQuestion.ts';
import { useHeldPosition } from './useHeldPosition.ts';
import { type Undo, undoneMessage, useUndo } from './useUndo.ts';

type SavedMove = SavedEntry & MoveState;

type Place = 'panel' | 'above' | 'card';

const MOVES: Record<ShelfName, ShelfName[]> = {
  TO_READ: ['READ'],
  CURRENTLY_READING: ['TO_READ'],
  READ: ['TO_READ', 'CURRENTLY_READING'],
};

const COUNTER_FROM_CHARACTERS_LEFT = 500;
// Shorter reviews are remarks, which can be changed without a question.
const LONG_REVIEW_CHARACTERS = 40;

function questionBeforeReplacing(review: string, replacement: string) {
  if (!replacement) return { question: 'Remove your review?', yes: 'Remove it' };
  const muchShorter = review.length >= LONG_REVIEW_CHARACTERS && replacement.length < review.length / 2;
  return muchShorter ? { question: 'Replace your review with a much shorter one?', yes: 'Replace it' } : null;
}

function Rating({ entry, inTurn }: { entry: BookPageEntry; inTurn: InTurn }) {
  const { sending, saved, problem, save } = useSave<number | null>(inTurn);
  const clearing = sending !== null && sending.value === null;
  const stars = useRef<HTMLDivElement>(null);

  async function rate(rating: number | null) {
    if (sending && sending.value === rating) return false;
    const change = { mutation: RateBookDocument, variables: { shelfEntryId: entry.id, rating } };
    return save(rating, rating === null ? 'Rating cleared' : 'Rating saved', change);
  }

  async function clear(pressed: HTMLButtonElement) {
    // The button goes with the rating.
    if (await rate(null)) refocus(stars.current?.querySelector('button') ?? null, pressed);
  }

  return (
    <Panel id="rating-heading" title="Rating">
      <Flex ref={stars} gap="1" align="center" wrap="wrap">
        <StarButtons rating={entry.rating} onRate={(rating) => void rate(rating)} />
        {entry.rating !== null && (
          <FocusKeepingButton
            type="button"
            size="2"
            variant="soft"
            color="gray"
            unavailable={clearing}
            onClick={(event) => {
              focusClicked(event);
              void clear(event.currentTarget);
            }}
          >
            Clear rating
          </FocusKeepingButton>
        )}
      </Flex>
      {/* The buttons above are the picture; this is the same thing in words. */}
      {entry.rating !== null && (
        <Text as="p" size="3" color="gray">
          {entry.rating} out of {MAX_RATING} stars
        </Text>
      )}
      <Confirmation reserved>{saved}</Confirmation>
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

const scrollOntoScreen = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

function Review({ entry, inTurn }: { entry: BookPageEntry; inTurn: InTurn }) {
  const saved = entry.review ?? '';
  const [typed, setTyped] = useState<string | null>(null);
  const [beingSaved, setBeingSaved] = useState<string | null>(null);
  const { sending, saved: confirmation, problem, save, forget } = useSave<string>(inTurn);
  const text = typed ?? saved;
  const replaced = sending ? sending.value : saved;
  const unavailable = text.trim() === replaced;
  const charactersLeft = MAX_REVIEW_CHARACTERS - text.length;
  const counterId = useId();
  const showsCounter = charactersLeft < COUNTER_FROM_CHARACTERS_LEFT;

  const [savedBefore, setSavedBefore] = useState(saved);
  if (saved !== savedBefore) {
    setSavedBefore(saved);
    const ownSaveLanded = saved === beingSaved?.trim();
    const nothingUnsaved = beingSaved === null && typed?.trim() === savedBefore;
    if (ownSaveLanded ? typed === beingSaved : nothingUnsaved) setTyped(null);
    if (ownSaveLanded) setBeingSaved(null);
  }

  const [asking, setAsking] = useState<{ typed: string; replaced: string; question: string; yes: string } | null>(null);
  // Sending the answer changes `replaced` too, and that must not close the question.
  if (asking && replaced !== asking.replaced && replaced !== asking.typed.trim()) setAsking(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  useFocusAfterQuestion(asking !== null, () => saveButton.current);

  async function send(written: string) {
    setBeingSaved(written);
    const review = written.trim();
    const change = { mutation: ReviewBookDocument, variables: { shelfEntryId: entry.id, review } };
    const worked = await save(review, review ? 'Review saved' : 'Review removed', change);
    if (!worked) setBeingSaved((latest) => (latest === written ? null : latest));
    return worked;
  }

  function keep() {
    forget();
    setAsking(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (unavailable) return;
    if (asking) return keep();
    const question = questionBeforeReplacing(replaced.trim(), text.trim());
    if (!question) return void send(text);
    forget();
    setAsking({ typed: text, replaced, ...question });
  }

  async function replace(asked: NonNullable<typeof asking>) {
    if (await send(asked.typed)) setAsking((latest) => (latest === asked ? null : latest));
  }

  return (
    <Panel id="review-heading" title="Review">
      <form onSubmit={submit}>
        <Flex direction="column" gap="3" align="start">
          <div style={{ width: '100%' }}>
            <Field label="What did you think?">
              <TextArea
                size="3"
                rows={5}
                value={text}
                maxLength={MAX_REVIEW_CHARACTERS}
                aria-describedby={showsCounter ? counterId : undefined}
                onKeyUp={showWholeAfterTab}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setAsking(null);
                  forget();
                }}
              />
            </Field>
            {showsCounter && (
              <Text as="p" id={counterId} size="2" color="gray">
                {charactersLeft} {charactersLeft === 1 ? 'character' : 'characters'} left
              </Text>
            )}
          </div>
          <FocusKeepingButton
            ref={saveButton}
            type="submit"
            size="3"
            className="below-header"
            aria-expanded={asking !== null}
            unavailable={unavailable}
            onClick={focusClicked}
          >
            Save review
          </FocusKeepingButton>
          {asking && (
            <Question
              question={asking.question}
              yes={asking.yes}
              no="Keep it"
              busy={sending !== null && sending.value === asking.typed.trim()}
              onYes={() => void replace(asking)}
              onNo={keep}
            />
          )}
        </Flex>
      </form>
      <Confirmation reserved>{confirmation}</Confirmation>
      {problem && (
        <div ref={scrollOntoScreen}>
          <Alert>{problem}</Alert>
        </div>
      )}
    </Panel>
  );
}

const PROGRESS_KINDS = {
  page: {
    label: 'I’m on page',
    switchTo: 'Use a percentage',
    other: 'percent',
    save: 'Save page',
    saved: 'Page saved',
    notWhole: 'The page must be a whole number',
  },
  percent: {
    label: 'I’m at percent',
    switchTo: 'Use a page number',
    other: 'page',
    save: 'Save percent',
    saved: 'Percentage saved',
    notWhole: `The percentage must be a whole number from 0 to ${MAX_PERCENT}`,
  },
} as const;

function Progress({
  entry,
  inTurn,
  headingRef,
}: {
  entry: BookPageEntry;
  inTurn: InTurn;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  // No kind until the reader types or switches, so that a newer answer can still change what it opens on.
  const [field, setField] = useState<{ kind: keyof typeof PROGRESS_KINDS | null; text: string }>({
    kind: null,
    text: '',
  });
  const [savesMade, setSavesMade] = useState(0);
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const { sending, saved, problem, save, forget, refuse } = useSave<string>(inTurn);
  const fieldInput = useRef<HTMLInputElement>(null);
  const problemPlace = useRef<HTMLDivElement>(null);
  const kind = field.kind ?? (entry.currentPercent === null ? 'page' : 'percent');
  const words = PROGRESS_KINDS[kind];
  const entered = field.text.trim();
  const sendingThis = `${kind} ${entered}`;
  const unavailable = sending !== null && sending.value === sendingThis;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (unavailable) return;
    setKeptHeight(null);
    if (!/^\d+$/.test(entered)) return refuse(words.notWhole);
    const change = { mutation: LogProgressDocument, variables: { shelfEntryId: entry.id, [kind]: Number(entered) } };
    if (await save(sendingThis, words.saved, change)) {
      setField((latest) => (latest.kind === kind && latest.text.trim() === entered ? { kind, text: '' } : latest));
      setSavesMade((count) => count + 1);
    }
  }

  function switchKind() {
    // The message goes, but its room stays, so that nothing below moves up.
    if (problemPlace.current) setKeptHeight(problemPlace.current.getBoundingClientRect().height);
    forget();
    // Drawn first, so that a screen reader announces the field by its new name.
    flushSync(() => setField({ kind: words.other, text: '' }));
    fieldInput.current!.focus();
  }

  return (
    <Panel id="progress-heading" title="Progress" headingRef={headingRef}>
      <PageProgress
        page={entry.currentPage}
        percent={entry.currentPercent}
        pageCount={entry.book.pages}
        as="p"
        size="3"
      />
      <form onSubmit={(event) => void submit(event)}>
        <Flex direction="column" gap="3" align="start">
          <Flex gap="3" align="end" wrap="wrap" width="100%">
            <div style={{ flex: '1 1 9rem' }}>
              <Field label={words.label}>
                <TextField.Root
                  ref={fieldInput}
                  size="3"
                  value={field.text}
                  inputMode="numeric"
                  onChange={(event) => {
                    setField({ kind, text: event.target.value });
                    forget();
                  }}
                />
              </Field>
            </div>
            <FocusKeepingButton
              type="submit"
              size="3"
              className="save-progress"
              unavailable={unavailable}
              onClick={focusClicked}
            >
              {words.save}
            </FocusKeepingButton>
          </Flex>
          <Button type="button" size="2" variant="soft" color="gray" onClick={switchKind}>
            {words.switchTo}
          </Button>
        </Flex>
      </form>
      <Confirmation reserved>{saved}</Confirmation>
      {(problem || keptHeight !== null) && (
        <div ref={problemPlace} style={{ minHeight: keptHeight ?? undefined }}>
          {problem && <Alert>{problem}</Alert>}
        </div>
      )}
      <ProgressHistory
        entryId={entry.id}
        // The dates decide which saves belong to this read.
        version={JSON.stringify([savesMade, entry.dateStarted, entry.reads])}
      />
    </Panel>
  );
}

function Finish({
  finish,
  busy,
}: {
  finish: (dateRead: string | null, reportFailure: (message: string) => void) => Promise<boolean>;
  busy: boolean;
}) {
  const [entry, setEntry] = useState(() => entryFor(null, 'day'));
  const [problem, setProblem] = useState<string | null>(null);
  const [fieldProblem, setFieldProblem] = useState<string | null>(null);
  const firstField = useRef<HTMLInputElement>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    setFieldProblem(null);
    const entered = entryDate(entry, firstField.current!.validity.badInput);
    if ('problem' in entered) return showAtField(entered.problem);
    // Or a date given as a month would be saved as today.
    if (dayMissing(entry)) return showAtField('Pick the day, or go back to the month and year');

    const pressed = (event.nativeEvent as SubmitEvent).submitter;
    const focusedAtPress = document.activeElement;
    // No date means today, in the family's time zone: the API works that out.
    await finish(entered.date, (message) => {
      if (!dateRefusedAsFuture(message)) return setProblem(message);
      const readerWaits = [document.body, pressed, focusedAtPress].includes(document.activeElement as HTMLElement);
      if (readerWaits) return showAtField(message);
      setFieldProblem(message);
    });
  }

  function showAtField(message: string) {
    flushSync(() => setFieldProblem(message));
    focusProblem(firstField.current!);
  }

  return (
    <Panel id="finish-heading" title="Finished?">
      <form noValidate onSubmit={(event) => void save(event)}>
        <Flex direction="column" gap="3" align="start">
          <PartialDateField
            title="Date finished (optional)"
            name="Finish date"
            entry={entry}
            problem={fieldProblem}
            firstFieldRef={firstField}
            style={{ alignSelf: 'stretch' }}
            onChange={(changed) => {
              setEntry(changed);
              setFieldProblem(null);
              setProblem(null);
            }}
          />
          <FocusKeepingButton type="submit" size="3" unavailable={busy} onClick={focusClicked}>
            I finished it
          </FocusKeepingButton>
        </Flex>
      </form>
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

function EditDates({
  entry,
  profileId,
  edit,
  busy,
  onFinishDateSaved,
}: {
  entry: BookPageEntry;
  profileId: string;
  edit: Edit;
  busy: boolean;
  onFinishDateSaved: () => void;
}) {
  // A book on Read shows one read's dates, and by the time of the save another can be the latest.
  const read = entry.shelf === 'READ' ? entry.reads[0] : undefined;

  function save(changes: DateChanges, reportFailure: (message: string) => void) {
    const onSaved = 'dateRead' in changes && {
      update: (cache: ApolloCache) => {
        dropCachedGoals(profileId)(cache);
        // Not after the await: the card must be gone before `useHeldPosition` measures how far the row moved.
        onFinishDateSaved();
      },
    };
    return read
      ? edit({ mutation: SetReadDatesDocument, variables: { readId: read.id, ...changes }, ...onSaved }, reportFailure)
      : edit(
          { mutation: SetReadingDatesDocument, variables: { shelfEntryId: entry.id, ...changes }, ...onSaved },
          reportFailure,
        );
  }

  return (
    <Panel id="dates-heading" title="Edit dates">
      <DatesForm
        fields={entry.shelf === 'READ' ? ['dateStarted', 'dateRead'] : ['dateStarted']}
        savedDates={read ?? entry}
        recentStart={entry.shelf === 'CURRENTLY_READING'}
        busy={busy}
        onSave={save}
      />
    </Panel>
  );
}

function Move({
  entry,
  move,
  readAgain,
  showReads,
  headingRef,
  busy,
  answered,
  confirmation,
  undo,
  onMoved,
  onAsk,
}: {
  entry: BookPageEntry;
  confirmation: string | null;
  undo: Undo | null;
  onMoved: (shelf: ShelfName) => void;
  onAsk: () => void;
  /** Resolves to whether the panel has a move to confirm, as `readAgain` does. */
  move: (
    shelf: ShelfName,
    reportFailure: (message: string) => void,
    finishedOn?: ReturnType<typeof finishVariables>,
  ) => Promise<boolean>;
  readAgain: (reportFailure: (message: string) => void) => Promise<boolean>;
  showReads: () => void;
  headingRef: Ref<HTMLHeadingElement>;
  busy: boolean;
  answered: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState<ShelfName | null>(null);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const [refused, setRefused] = useState<RefusedDate>();
  const [keptFrom, setKeptFrom] = useState<ShelfName | null>(null);
  const showReadsButton = useRef<HTMLButtonElement>(null);
  const [focusInQuestion, setFocusInQuestion] = useState(false);
  const trackFocus = {
    onFocus: () => setFocusInQuestion(true),
    onBlur: (event: FocusEvent) => setFocusInQuestion(event.currentTarget.contains(event.relatedTarget)),
  };
  const moveButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const { row: shelfButtons, hold } = useHeldPosition<HTMLDivElement>(!busy);
  const question = confirming && moveQuestion(entry.shelf, confirming, entry);
  const notice = keptFrom && keptOnReadNotice(entry.shelf, keptFrom, entry.reads.length);
  const asksFirst = (shelf: ShelfName) =>
    entry.shelf === 'READ' && !keptOnReadNotice(entry.shelf, shelf, entry.reads.length);

  useEffect(() => {
    if (keptFrom) focusBelowHeader(showReadsButton.current);
  }, [keptFrom]);

  // What was asked about the reads as they were must not be answered about others.
  const reads = JSON.stringify(entry.reads);
  const [readsBefore, setReadsBefore] = useState(reads);
  const [closedUnderReader, setClosedUnderReader] = useState(0);
  if (reads !== readsBefore) {
    setReadsBefore(reads);
    if ((confirming || keptFrom) && focusInQuestion) setClosedUnderReader((times) => times + 1);
    setConfirming(null);
    setKeptFrom(null);
  }

  useEffect(() => {
    if (!closedUnderReader) return;
    // No one button stands for the question that closed, so the group around them takes it.
    if (document.activeElement === document.body) focusWithoutScrolling(shelfButtons.current);
  }, [closedUnderReader, shelfButtons]);

  // "Start reading" moves the book from outside this panel, which may still be asking or refusing.
  const [shelfBefore, setShelfBefore] = useState(entry.shelf);
  if (entry.shelf !== shelfBefore) {
    setShelfBefore(entry.shelf);
    setAsking(false);
    setConfirming(null);
    setKeptFrom(null);
    setProblem(null);
  }

  async function confirmMove(shelf: ShelfName, moved: Promise<boolean>) {
    if (await moved) onMoved(shelf);
  }

  function choose(shelf: ShelfName) {
    setProblem(null);
    onAsk();
    setKeptFrom(null);
    setRefused(undefined);
    if (shelf === 'READ') return setAsking(true);
    setAsking(false);
    if (keptOnReadNotice(entry.shelf, shelf, entry.reads.length)) {
      setConfirming(null);
      return setKeptFrom(shelf);
    }
    if (asksFirst(shelf)) return setConfirming(shelf);
    moveBack(shelf);
  }

  function moveBack(shelf: ShelfName) {
    setConfirming(null);
    setProblem(null);
    // Moving off "Reading now" removes the panels above. The card for "Read" scrolls to itself.
    if (shelf !== 'READ') hold();
    void confirmMove(shelf, move(shelf, setProblem));
  }

  function finish(answer: FinishAnswer) {
    setFirstChoice(answer.choice);
    setAsking(false);
    // The question is about to go; keep focus here without scrolling the page.
    shelfButtons.current?.focus({ preventScroll: true });
    void confirmMove(
      'READ',
      move('READ', (message) => reportFinishFailure(answer, message), finishVariables(answer)),
    );
  }

  function reportFinishFailure(answer: FinishAnswer, message: string) {
    if (answer.choice !== 'pick-a-date' || !dateRefusedAsFuture(message)) return setProblem(message);
    const takeFocus = document.activeElement === shelfButtons.current || document.activeElement === document.body;
    setRefused({ dateRead: answer.dateRead, message, takeFocus });
    setAsking(true);
  }

  function cancel() {
    moveButtons.current[confirming ?? keptFrom ?? 'READ']?.focus();
    setAsking(false);
    setConfirming(null);
    setKeptFrom(null);
  }

  return (
    <Panel id="move-heading" title="Move to" headingRef={headingRef}>
      <Flex gap="2" wrap="wrap" ref={shelfButtons} role="group" aria-labelledby="move-heading" tabIndex={-1}>
        {MOVES[entry.shelf].map((shelf) => (
          <FocusKeepingButton
            key={shelf}
            ref={(button) => {
              moveButtons.current[shelf] = button;
            }}
            type="button"
            size="3"
            variant="soft"
            highContrast
            aria-expanded={asksFirst(shelf) ? confirming === shelf : undefined}
            unavailable={busy}
            onClick={(event) => {
              focusClicked(event);
              if (confirming === shelf) return cancel();
              choose(shelf);
            }}
          >
            {SHELF_NAMES[shelf]}
          </FocusKeepingButton>
        ))}
      </Flex>
      {asking && (
        <FinishQuestion
          firstChoice={firstChoice}
          refused={refused}
          unavailable={busy}
          onAnswer={finish}
          onCancel={cancel}
        />
      )}
      {confirming && question && (
        <div {...trackFocus}>
          <Question
            key={confirming}
            question={question}
            yes="Move it"
            no="Cancel"
            yesUnavailable={busy || !answered}
            onYes={() => {
              // The question is about to go; a refused save must not leave focus on the page's top.
              shelfButtons.current?.focus({ preventScroll: true });
              moveBack(confirming);
            }}
            onNo={cancel}
          />
        </div>
      )}
      {notice && (
        <Flex {...trackFocus} direction="column" gap="2">
          <Text size="3" role="status">
            {notice}
          </Text>
          <Flex gap="2" wrap="wrap">
            <Button ref={showReadsButton} type="button" size="3" className="below-header" onClick={showReads}>
              Show the reads
            </Button>
            <FocusKeepingButton
              type="button"
              size="3"
              variant="soft"
              highContrast
              unavailable={busy}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setProblem(null);
                void confirmMove('CURRENTLY_READING', readAgain(setProblem));
              }}
            >
              Read it again
            </FocusKeepingButton>
            <Button type="button" size="3" variant="soft" color="gray" onClick={cancel}>
              Cancel
            </Button>
          </Flex>
        </Flex>
      )}
      <UndoLine message={confirmation} undo={undo} reserved />
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

function useOnceTrue(now: boolean) {
  const [wasTrue, setWasTrue] = useState(false);
  if (now && !wasTrue) setWasTrue(true);
  return now || wasTrue;
}

// Latched, so that nothing is taken from a reader who is on the page.
function useRatingAndReview(entry: BookPageEntry | null | undefined) {
  const begun = Boolean(entry && entry.shelf !== 'TO_READ');
  const rating = useOnceTrue(begun || Boolean(entry?.rating));
  const review = useOnceTrue(begun || Boolean(entry?.review));
  // Set by the first entry only: a "Move to" that changed columns would jump from under the reader.
  const [moveFirst, setMoveFirst] = useState<boolean | null>(null);
  if (entry && moveFirst === null) setMoveFirst(!rating && !review);
  return { rating, review, moveFirst };
}

/** A reader's copy of one book: where it is on their shelves, and everything they can change about it. */
export default function BookPage() {
  const { profileId = '', bookId = '' } = useParams();
  // Keyed, so that nothing said or typed about one book stays for the next.
  return <Book key={`${profileId}/${bookId}`} profileId={profileId} bookId={bookId} />;
}

function Book({ profileId, bookId }: { profileId: string; bookId: string }) {
  // Always ask again, so a change made elsewhere (or by someone else in the family) shows.
  const { data, loading, error, refetch } = useQuery(BookPageDocument, {
    variables: { id: profileId, bookId },
    fetchPolicy: 'cache-and-network',
  });
  const answered = useAnswered(loading, error);
  const client = useApolloClient();
  const inTurn = turnsFor(client);
  const { edit, run, busy } = useEdit(inTurn);
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId, { suggestsNextBooks: true });
  const navigate = useNavigate();
  const title = useRef<HTMLHeadingElement>(null);
  const startedHere = useRef(false);
  const [finishedWithoutCard, setFinishedWithoutCard] = useState(false);
  const [removing, setRemoving] = useState(false);
  const cardPlace = useRef<HTMLDivElement>(null);
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const stoppedHere = useRef(false);
  const [confirmation, setConfirmation] = useState<{ place: Place; shelf: ShelfName; message: string } | null>(null);
  const undo = useUndo(profileId, run);
  const readsList = useRef<HTMLUListElement>(null);
  const moveHeading = useRef<HTMLHeadingElement>(null);
  const shown = useRatingAndReview(data?.profile?.entry);

  // An effect, because the finishing panel is only surely gone once React has rendered.
  useEffect(() => {
    if (!finishedWithoutCard) return;
    // oxlint-disable-next-line react/set-state-in-effect
    setFinishedWithoutCard(false);
    if (document.activeElement === document.body) focusBelowHeader(title.current);
  }, [finishedWithoutCard]);

  const back = <BackLink to={`/p/${profileId}`}>Back to the shelves</BackLink>;
  // Shaped like the loaded page, so that the link stays the same element, and keeps focus.
  const waiting = (
    <Flex direction="column" gap="5">
      {back}
      {error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />}
    </Flex>
  );

  if (!data) return waiting;
  if (!data.profile) return <NotFound />;

  const { entry } = data.profile;
  if (!entry) {
    if (removing) return null;
    // A saved answer can be older than the book, so only a new one can say it is not there.
    if (error || loading) return waiting;
    return <BookNotFound profileId={profileId} readerName={data.profile.name} />;
  }

  const { book } = entry;
  const shelvedBookId = idOfShelvedBook(book);
  const seriesText = seriesLabel(book);
  const readSeveralTimes = entry.shelf === 'READ' && entry.reads.length > 1;
  const readingAgain = entry.shelf === 'CURRENTLY_READING' && entry.reads.length > 0;
  const move = async (
    shelf: ShelfName,
    reportFailure: (message: string) => void,
    finishedOn?: ReturnType<typeof finishVariables>,
  ) => {
    setKeptHeight(null);
    forgetMove();
    let cardShown = false;
    const worked = await run(async (change) => {
      cardShown = await celebrate({ shelf, dateUnknown: finishedOn?.dateUnknown }, () =>
        moveWithUndo(change, async () => {
          const variables = { profileId, bookId: shelvedBookId, shelf, ...finishedOn, seenRead: seenRead(entry) };
          const { data } = await client.mutate({ mutation: AddToShelfDocument, variables });
          return data!.addToShelf;
        }),
      );
    }, reportFailure);
    if (worked && cardShown) confirm('card', 'READ');
    return worked && !cardShown;
  };

  function forgetMove() {
    setConfirmation(null);
    undo.forget();
  }

  async function moveWithUndo(change: number, save: () => Promise<SavedMove>) {
    const { saved, made } = await makeMove(client, profileId, shelvedBookId, save);
    undo.offerUndo(made, change);
    return saved;
  }

  const confirm = (place: Place, shelf: ShelfName, message = `Moved to ${SHELF_NAMES[shelf]}`) =>
    setConfirmation({ place, shelf, message });

  function confirmationAt(place: Place) {
    if (confirmation?.place !== place) return null;
    if (entry!.shelf !== (undo.undone ?? confirmation.shelf)) return null;
    return undo.undone ? undoneMessage(undo.undone) : confirmation.message;
  }

  const undoAt = (place: Place) => (confirmation?.place === place ? undo : null);

  // Asking is not yet a change, so a message with an Undo, or with why it failed, stays.
  function dropSettledConfirmation() {
    if (!undo.available && !undo.problem) setConfirmation(null);
  }

  async function startReading(reportFailure: (message: string) => void) {
    startedHere.current = true;
    const moved = await move('CURRENTLY_READING', reportFailure);
    if (!moved) startedHere.current = false;
    return moved;
  }

  function focusStartedProgress(heading: HTMLHeadingElement | null) {
    if (!heading || !startedHere.current) return;
    startedHere.current = false;
    if (document.activeElement === document.body) focusBelowHeader(heading);
  }

  async function readAgain(reportFailure: (message: string) => void) {
    forgetMove();
    // Or the card for the last finish would come back with the book.
    closeCelebration();
    setKeptHeight(null);
    startedHere.current = true;
    const moved = await run(
      (change) =>
        moveWithUndo(change, async () => {
          const variables = { shelfEntryId: entry!.id };
          const { data } = await client.mutate({ mutation: ReadAgainDocument, variables });
          return data!.readAgain;
        }),
      reportFailure,
    );
    if (!moved) startedHere.current = false;
    return moved;
  }

  async function startFromAbove(reportFailure: (message: string) => void) {
    const start = entry!.shelf === 'READ' ? readAgain : startReading;
    if (await start(reportFailure)) confirm('above', 'CURRENTLY_READING');
  }

  async function stopReadingAgain(reportFailure: (message: string) => void) {
    forgetMove();
    stoppedHere.current = true;
    const stopped = await run(
      (change) =>
        moveWithUndo(change, async () => {
          const variables = { shelfEntryId: entry!.id };
          const { data } = await client.mutate({ mutation: StopReadingAgainDocument, variables });
          return data!.stopReadingAgain;
        }),
      reportFailure,
    );
    if (stopped) confirm('above', 'READ', `Moved back to ${SHELF_NAMES.READ}`);
    else stoppedHere.current = false;
  }

  function focusReadItAgain(button: HTMLButtonElement | null) {
    if (!button || !stoppedHere.current) return;
    stoppedHere.current = false;
    if (document.activeElement === document.body) focusBelowHeader(button);
  }

  const finish = async (dateRead: string | null, reportFailure: (message: string) => void) => {
    forgetMove();
    let cardShown = false;
    const worked = await run(async (change) => {
      cardShown = await celebrate({ shelf: 'READ' }, () =>
        moveWithUndo(change, async () => {
          const variables = { shelfEntryId: entry.id, dateRead };
          const { data } = await client.mutate({ mutation: FinishBookDocument, variables });
          return data!.finishBook;
        }),
      );
    }, reportFailure);
    if (worked && cardShown) confirm('card', 'READ');
    if (worked && !cardShown) {
      setFinishedWithoutCard(true);
      confirm('above', 'READ');
    }
    return worked;
  };

  function closeCard() {
    closeCelebration();
    // Closing the card is no change, so its Undo moves to the top of the page.
    if (undo.available) setConfirmation((shown) => shown && { ...shown, place: 'above' });
    focusBelowHeader(title.current);
  }

  // The page can be scrolled up only so far, so whatever height that cannot take up stays where the card was.
  function closeCardInPlace() {
    if (!cardPlace.current) return;
    setKeptHeight(Math.max(0, cardPlace.current.offsetHeight - window.scrollY));
    closeCelebration();
  }

  // The card goes as its move is undone, and nothing may slide into its place under a second press.
  async function undoFromCard() {
    setKeptHeight(cardPlace.current?.offsetHeight ?? null);
    const worked = await undo.undo();
    if (worked === null) return;
    if (worked) closeCelebration();
    else setKeptHeight(null);
  }

  const cardLine = confirmation?.place === 'card' && undo.offered && (
    <UndoLine message={confirmationAt('card')} undo={undo} onPress={() => void undoFromCard()} />
  );
  const undoingFromCard = confirmation?.place === 'card' && (undo.undoing || Boolean(undo.undone ?? undo.problem));

  const cardAsksForRating = entry.shelf === 'READ' && Boolean(celebration?.offerStars);
  const ratingAndReview = (
    <>
      {shown.rating && !cardAsksForRating && <Rating key={`rating-${entry.id}`} entry={entry} inTurn={inTurn} />}
      {shown.review && <Review key={`review-${entry.id}`} entry={entry} inTurn={inTurn} />}
    </>
  );
  const moveReadsAndDates = (
    <>
      <Move
        key={`move-${entry.id}`}
        entry={entry}
        move={move}
        readAgain={readAgain}
        showReads={() => focusBelowHeader(readsList.current)}
        headingRef={moveHeading}
        busy={busy}
        answered={answered}
        confirmation={confirmationAt('panel')}
        undo={undoAt('panel')}
        onMoved={(shelf) => confirm('panel', shelf)}
        onAsk={dropSettledConfirmation}
      />
      {/* After "Move to", so that moving a book to Read does not push that panel down. */}
      <ReadsPanel
        key={`reads-${entry.id}`}
        entry={entry}
        profileId={profileId}
        edit={edit}
        busy={busy}
        answered={answered}
        listRef={readsList}
        onReadsChanging={closeCardInPlace}
        onPanelGone={() => {
          if (document.activeElement === document.body) focusBelowHeader(moveHeading.current);
        }}
      />
      {/* Keyed by the shelf too, so that nothing typed for a field that was hidden comes back. */}
      {entry.shelf !== 'TO_READ' && !readSeveralTimes && (
        <EditDates
          key={`dates-${entry.id}-${entry.shelf}`}
          entry={entry}
          profileId={profileId}
          edit={edit}
          busy={busy}
          onFinishDateSaved={closeCardInPlace}
        />
      )}
    </>
  );
  // Each group keeps its place in the tree for the whole visit, so no panel is ever remounted.
  const [firstColumn, secondColumn] = shown.moveFirst
    ? [moveReadsAndDates, ratingAndReview]
    : [ratingAndReview, moveReadsAndDates];
  const twoColumns = shown.rating || shown.review;

  return (
    <Flex direction="column" gap="5">
      {back}
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      <div className="book-head">
        <Cover url={book.coverUrl} size="lg" />
        <div className="book-body">
          <Flex direction="column" gap="2">
            <PageHeading
              titleParts={[book.title, data.profile.name]}
              size={{ initial: '6', sm: '8' }}
              ref={title}
              className="below-header"
            >
              {book.title}
            </PageHeading>
            {book.subtitle && (
              <Text as="p" size="4" className="book-subtitle">
                {book.subtitle}
              </Text>
            )}
            <Text as="p" size="4" color="gray">
              by {book.authors.join(', ')}
            </Text>
            {seriesText && (
              <Text as="p" size="3" color="gray">
                {seriesText}
              </Text>
            )}
            <YearAndPages releaseYear={book.releaseYear} pages={book.pages} as="p" size="3" />
            <Text as="p" size="3">
              On {data.profile.name}’s shelf: <Strong>{SHELF_NAMES[entry.shelf]}</Strong>
              {readSeveralTimes ? (
                <> · {timesRead(entry.reads.length)}</>
              ) : (
                <>
                  {entry.shelf !== 'TO_READ' && entry.dateStarted && <> · Started {formatDate(entry.dateStarted)}</>}
                  {entry.shelf === 'READ' && entry.dateRead && <> · Finished {formatDate(entry.dateRead)}</>}
                </>
              )}
            </Text>
            {book.sourceId === null && (
              <Flex mt="1">
                <Button asChild size="2" variant="soft" color="gray">
                  <Link to={`/p/${profileId}/book/${book.id}/edit`} state={{ fromBookPage: true }}>
                    Edit this book
                  </Link>
                </Button>
              </Flex>
            )}
          </Flex>
        </div>
        <div className="book-actions">
          {/* One button for both, so that a refused "Start reading" keeps it when the book turns out to be Read. */}
          {entry.shelf !== 'CURRENTLY_READING' && (
            <StartButton
              key={`start-${entry.id}`}
              label={entry.shelf === 'READ' ? 'Read it again' : 'Start reading'}
              start={(reportFailure) => void startFromAbove(reportFailure)}
              busy={busy}
              buttonRef={entry.shelf === 'READ' ? focusReadItAgain : undefined}
            />
          )}
          {readingAgain && (
            <StopReadingAgain
              key={`stop-${entry.id}`}
              stop={(reportFailure) => void stopReadingAgain(reportFailure)}
              busy={busy}
              progressLogged={Boolean(entry.currentPage || entry.currentPercent)}
              onAsk={dropSettledConfirmation}
            />
          )}
          <UndoLine message={confirmationAt('above')} undo={undoAt('above')} />
        </div>
      </div>
      {book.description && (
        <Text as="p" size="3" className={book.sourceId === null ? 'typed-description' : undefined}>
          {book.description}
        </Text>
      )}

      <Flex direction="column" gap="4">
        {/* First, so that the panels an undo brings back come after the space the card held. */}
        {(((celebration || keptHeight !== null) && entry.shelf === 'READ') || undoingFromCard) && (
          <div ref={cardPlace} className="finished-place kept-place" style={{ height: keptHeight ?? undefined }}>
            {celebration && entry.shelf === 'READ' ? (
              <FinishedCard
                title={book.title}
                celebration={celebration}
                confirmation={cardLine}
                suggestNextFor={profileId}
                onClose={closeCard}
              />
            ) : (
              undoingFromCard && cardLine
            )}
          </div>
        )}
        <Grid columns={twoColumns ? { initial: '1', md: 'minmax(0, 2fr) minmax(0, 1fr)' } : '1'} gap="4">
          <Flex direction="column" gap="4" className="book-column">
            {entry.shelf === 'CURRENTLY_READING' && (
              <Progress key={`progress-${entry.id}`} entry={entry} inTurn={inTurn} headingRef={focusStartedProgress} />
            )}
            {entry.shelf === 'CURRENTLY_READING' && <Finish key={`finish-${entry.id}`} finish={finish} busy={busy} />}
            {firstColumn}
          </Flex>
          {/* Left out while empty, or a phone gets a gap after the first column. */}
          {twoColumns && (
            <Flex direction="column" gap="4" className="book-column">
              {secondColumn}
            </Flex>
          )}
        </Grid>
      </Flex>

      <RemoveFromShelf
        profileId={profileId}
        entryId={entry.id}
        title={book.title}
        readerName={data.profile.name}
        inTurn={inTurn}
        onLeavingCache={() => setRemoving(true)}
        onRemoved={() =>
          navigate(`/p/${profileId}`, { state: { removed: { entryId: entry.id, bookId: book.id, title: book.title } } })
        }
      />
    </Flex>
  );
}
