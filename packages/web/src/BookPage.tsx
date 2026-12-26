import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Grid, Strong, Text, TextArea, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FocusEvent, type FormEvent, type Ref, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import Cover from './Cover.tsx';
import DatesForm, { type DateChanges } from './DatesForm.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion from './FinishQuestion.tsx';
import { focusBelowHeader, focusWithoutScrolling, refocus } from './focus.ts';
import { formatDate, seriesLabel, timesRead } from './format.ts';
import NotFound from './NotFound.tsx';
import PageHeading from './PageHeading.tsx';
import { StartButton, StopReadingAgain } from './ReadingButtons.tsx';
import ReadsPanel from './ReadsPanel.tsx';
import RemoveFromShelf from './RemoveFromShelf.tsx';
import {
  ADD_TO_SHELF,
  BOOK_PAGE,
  type BookPageData,
  type BookPageEntry,
  FINISH_BOOK,
  LOG_PROGRESS,
  RATE_BOOK,
  READ_AGAIN,
  REVIEW_BOOK,
  SET_READ_DATES,
  SET_READING_DATES,
  type ShelfName,
  STOP_READING_AGAIN,
} from './queries.ts';
import { keptOnReadNotice, moveQuestion, seenRead, SHELF_NAMES } from './shelfMoves.ts';
import StarButtons from './StarButtons.tsx';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { useAnswered } from './useAnswered.ts';
import { type SavedEntry, useCelebration } from './useCelebration.ts';
import { dropCachedGoals, type Edit, useEdit } from './useEdit.ts';
import { useHeldPosition } from './useHeldPosition.ts';

const MOVES: Record<ShelfName, ShelfName[]> = {
  TO_READ: ['READ'],
  CURRENTLY_READING: ['TO_READ'],
  READ: ['TO_READ', 'CURRENTLY_READING'],
};

// Matches the API's limit on a review.
const MAX_REVIEW_CHARACTERS = 5000;

function Rating({ entry, edit, busy }: { entry: BookPageEntry; edit: Edit; busy: boolean }) {
  const rate = (rating: number | null) =>
    edit({ mutation: RATE_BOOK, variables: { shelfEntryId: entry.id, rating } });
  return (
    <Panel id="rating-heading" title="Rating">
      <Flex gap="1" align="center" wrap="wrap">
        <StarButtons rating={entry.rating} disabled={busy} onRate={(stars) => void rate(stars)} />
        {entry.rating !== null && (
          <Button type="button" variant="soft" color="gray" disabled={busy} onClick={() => void rate(null)}>
            Clear rating
          </Button>
        )}
      </Flex>
      {/* The buttons above are the picture; this is the same thing in words. */}
      {entry.rating !== null && (
        <Text as="p" size="3" color="gray">
          {entry.rating} out of 5 stars
        </Text>
      )}
    </Panel>
  );
}

const scrollOntoScreen = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

function Review({ entry, edit, busy }: { entry: BookPageEntry; edit: Edit; busy: boolean }) {
  const saved = entry.review ?? '';
  const [typed, setTyped] = useState<string | null>(null);
  const [beingSaved, setBeingSaved] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const text = typed ?? saved;
  const unavailable = busy || text.trim() === saved;

  const [savedBefore, setSavedBefore] = useState(saved);
  if (saved !== savedBefore) {
    setSavedBefore(saved);
    const ownSaveLanded = saved === beingSaved?.trim();
    const nothingUnsaved = beingSaved === null && typed?.trim() === savedBefore;
    if (ownSaveLanded ? typed === beingSaved : nothingUnsaved) setTyped(null);
    if (ownSaveLanded) setBeingSaved(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (unavailable) return;
    setProblem(null);
    setBeingSaved(text);
    const variables = { shelfEntryId: entry.id, review: text.trim() };
    if (!(await edit({ mutation: REVIEW_BOOK, variables }, setProblem))) setBeingSaved(null);
  }

  return (
    <Panel id="review-heading" title="Review">
      <form onSubmit={(event) => void save(event)}>
        <Flex direction="column" gap="3" align="start">
          <div style={{ width: '100%' }}>
            <Field label="What did you think?">
              <TextArea
                size="3"
                rows={5}
                value={text}
                maxLength={MAX_REVIEW_CHARACTERS}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setProblem(null);
                }}
              />
            </Field>
          </div>
          {/* Not `disabled`, which would drop the focus of whoever just pressed it. */}
          <Button type="submit" aria-disabled={unavailable} data-disabled={unavailable || undefined}>
            Save review
          </Button>
        </Flex>
      </form>
      {problem && (
        <div ref={scrollOntoScreen}>
          <Alert>{problem}</Alert>
        </div>
      )}
    </Panel>
  );
}

function Progress({ entry, edit, busy, headingRef }: {
  entry: BookPageEntry;
  edit: Edit;
  busy: boolean;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const page = text.trim();
    if (!/^\d+$/.test(page)) return setProblem('The page must be a whole number');
    setProblem(null);
    if (await edit({ mutation: LOG_PROGRESS, variables: { shelfEntryId: entry.id, page: Number(page) } })) setText('');
  }

  const { currentPage } = entry;
  return (
    <Panel id="progress-heading" title="Progress" headingRef={headingRef}>
      {currentPage !== null && (
        <>
          <Text as="p" size="3">
            {entry.book.pages ? `Page ${currentPage} of ${entry.book.pages}` : `Page ${currentPage}`}
          </Text>
          {/* The words above say it; the bar is only for the eye. */}
          {entry.book.pages ? (
            <progress aria-hidden="true" value={Math.min(currentPage, entry.book.pages)} max={entry.book.pages} />
          ) : null}
        </>
      )}
      <form onSubmit={(event) => void save(event)}>
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 10rem' }}>
            <Field label="I’m on page">
              <TextField.Root size="3" value={text} inputMode="numeric" onChange={(event) => setText(event.target.value)} />
            </Field>
          </div>
          <Button type="submit" size="3" disabled={busy}>
            Save page
          </Button>
        </Flex>
      </form>
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

function Finish({ finish, busy }: {
  finish: (dateRead: string | null, reportFailure: (message: string) => void) => Promise<boolean>;
  busy: boolean;
}) {
  const [date, setDate] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setProblem(null);
    const pressed = (event.nativeEvent as SubmitEvent).submitter;
    // No date means today, in the family's time zone: the API works that out.
    const worked = await finish(date || null, setProblem);
    if (!worked) refocus(input.current, pressed);
  }

  return (
    <Panel id="finish-heading" title="Finished?">
      <form onSubmit={(event) => void save(event)}>
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 10rem' }}>
            <Field label="Date finished (optional)">
              <TextField.Root ref={input} size="3" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
          </div>
          <Button type="submit" size="3" disabled={busy}>
            I finished it
          </Button>
        </Flex>
      </form>
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

function EditDates({ entry, profileId, edit, busy, onFinishDateSaved }: {
  entry: BookPageEntry;
  profileId: string;
  edit: Edit;
  busy: boolean;
  onFinishDateSaved: () => void;
}) {
  // A book on Read shows one read's dates, and by the time of the save another can be the latest.
  const read = entry.shelf === 'READ' ? entry.reads[0] : undefined;

  function save(changes: DateChanges, reportFailure: (message: string) => void) {
    return edit(
      {
        ...(read
          ? { mutation: SET_READ_DATES, variables: { readId: read.id, ...changes } }
          : { mutation: SET_READING_DATES, variables: { shelfEntryId: entry.id, ...changes } }),
        ...('dateRead' in changes && {
          update: (cache) => {
            dropCachedGoals(profileId)(cache);
            // Not after the await: the card must be gone before `useHeldPosition` measures how far the row moved.
            onFinishDateSaved();
          },
        }),
      },
      reportFailure,
    );
  }

  return (
    <Panel id="dates-heading" title="Edit dates">
      <DatesForm
        fields={entry.shelf === 'READ' ? ['dateStarted', 'dateRead'] : ['dateStarted']}
        savedDates={read ?? entry}
        busy={busy}
        onSave={save}
      />
    </Panel>
  );
}

function Move({ entry, move, readAgain, showReads, headingRef, busy, answered }: {
  entry: BookPageEntry;
  move: (shelf: ShelfName, reportFailure: (message: string) => void, finishedOn?: ReturnType<typeof finishVariables>) => void;
  readAgain: (reportFailure: (message: string) => void) => void;
  showReads: () => void;
  headingRef: Ref<HTMLHeadingElement>;
  busy: boolean;
  answered: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState<ShelfName | null>(null);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const [keptFrom, setKeptFrom] = useState<ShelfName | null>(null);
  const showReadsButton = useRef<HTMLButtonElement>(null);
  const [focusInQuestion, setFocusInQuestion] = useState(false);
  const trackFocus = {
    onFocus: () => setFocusInQuestion(true),
    onBlur: (event: FocusEvent) => setFocusInQuestion(event.currentTarget.contains(event.relatedTarget)),
  };
  const moveButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const moveButton = useRef<HTMLButtonElement>(null);
  const { row: shelfButtons, hold } = useHeldPosition<HTMLDivElement>(!busy);
  const question = confirming && moveQuestion(entry.shelf, confirming, entry);
  const notice = keptFrom && keptOnReadNotice(entry.shelf, keptFrom, entry.reads.length);

  useEffect(() => {
    if (confirming) focusBelowHeader(moveButton.current);
  }, [confirming]);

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
    // The move buttons can still be disabled, so the group around them takes it.
    if (document.activeElement === document.body) focusWithoutScrolling(shelfButtons.current);
  }, [closedUnderReader]);

  // "Start reading" moves the book from outside this panel, which may still be asking or refusing.
  const [shelfBefore, setShelfBefore] = useState(entry.shelf);
  if (entry.shelf !== shelfBefore) {
    setShelfBefore(entry.shelf);
    setAsking(false);
    setConfirming(null);
    setKeptFrom(null);
    setProblem(null);
  }

  function choose(shelf: ShelfName) {
    setProblem(null);
    setKeptFrom(null);
    if (shelf === 'READ') return setAsking(true);
    setAsking(false);
    if (keptOnReadNotice(entry.shelf, shelf, entry.reads.length)) {
      setConfirming(null);
      return setKeptFrom(shelf);
    }
    if (entry.shelf === 'READ') return setConfirming(shelf);
    moveBack(shelf);
  }

  function moveBack(shelf: ShelfName) {
    setConfirming(null);
    // The pressed button is about to be disabled; a refused save must not leave focus on the page's top.
    shelfButtons.current?.focus({ preventScroll: true });
    // Moving off "Reading now" removes the panels above. The card for "Read" scrolls to itself.
    if (shelf !== 'READ') hold();
    move(shelf, setProblem);
  }

  function finish(answer: FinishAnswer) {
    setFirstChoice(answer.choice);
    setAsking(false);
    // The question is about to go; keep focus here without scrolling the page.
    shelfButtons.current?.focus({ preventScroll: true });
    move('READ', setProblem, finishVariables(answer));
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
          <Button
            key={shelf}
            ref={(button) => {
              moveButtons.current[shelf] = button;
            }}
            type="button"
            variant="soft"
            disabled={busy}
            onClick={() => choose(shelf)}
          >
            {SHELF_NAMES[shelf]}
          </Button>
        ))}
      </Flex>
      {asking && (
        <FinishQuestion firstChoice={firstChoice} disabled={busy} onAnswer={finish} onCancel={cancel} />
      )}
      {confirming && (
        <Flex {...trackFocus} direction="column" gap="2">
          <Text size="3" role="status">
            {question}
          </Text>
          <Flex gap="2">
            {/* Not `disabled`, which could not take the focus while the page is still loading. */}
            <Button
              ref={moveButton}
              type="button"
              size="3"
              className="below-header"
              aria-disabled={busy || !answered}
              data-disabled={busy || !answered || undefined}
              onClick={() => !busy && answered && moveBack(confirming)}
            >
              Move it
            </Button>
            <Button type="button" size="3" variant="soft" color="gray" onClick={cancel}>
              Cancel
            </Button>
          </Flex>
        </Flex>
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
            {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
            <Button
              type="button"
              size="3"
              variant="soft"
              aria-disabled={busy}
              data-disabled={busy || undefined}
              onClick={(event) => {
                if (busy) return;
                event.currentTarget.focus({ preventScroll: true });
                setProblem(null);
                readAgain(setProblem);
              }}
            >
              Read it again
            </Button>
            <Button type="button" size="3" variant="soft" color="gray" onClick={cancel}>
              Cancel
            </Button>
          </Flex>
        </Flex>
      )}
      {problem && <Alert>{problem}</Alert>}
    </Panel>
  );
}

/** A reader's copy of one book: where it is on their shelves, and everything they can change about it. */
export default function BookPage() {
  const { profileId = '', bookId = '' } = useParams();
  // Keyed, so that nothing said or typed about one book stays for the next.
  return <Book key={`${profileId}/${bookId}`} profileId={profileId} bookId={bookId} />;
}

function Book({ profileId, bookId }: { profileId: string; bookId: string }) {
  // Always ask again, so a change made elsewhere (or by someone else in the family) shows.
  const { data, loading, error, refetch } = useQuery<BookPageData>(BOOK_PAGE, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });
  const answered = useAnswered(loading, error);
  const { edit, run, busy, error: editError } = useEdit();
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId);
  const client = useApolloClient();
  const navigate = useNavigate();
  const title = useRef<HTMLHeadingElement>(null);
  const startedHere = useRef(false);
  const [finishedWithoutCard, setFinishedWithoutCard] = useState(false);
  const [removing, setRemoving] = useState(false);
  const cardPlace = useRef<HTMLDivElement>(null);
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const stoppedHere = useRef(false);
  const [shelfAnnouncement, setShelfAnnouncement] = useState('');
  const readsList = useRef<HTMLUListElement>(null);
  const moveHeading = useRef<HTMLHeadingElement>(null);

  // An effect, because the finishing panel is only surely gone once React has rendered.
  useEffect(() => {
    if (!finishedWithoutCard) return;
    setFinishedWithoutCard(false);
    if (document.activeElement === document.body) focusBelowHeader(title.current);
  }, [finishedWithoutCard]);

  if (!data) return error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />;
  if (!data.profile) return <NotFound />;

  const entry = data.profile.shelf.find((e) => e.book.id === bookId);
  if (!entry) {
    if (removing) return null;
    // A saved shelf can be older than the book, so only an answer can say it is not there.
    if (error) return <ErrorAlert error={error} onRetry={refetch} />;
    if (loading) return <Loading />;
    return (
      <Card size="4" className="centered-card">
        <Flex direction="column" gap="3" align="start">
          <PageHeading titleParts={['Book not found', data.profile.name]} size="6">
            Book not found
          </PageHeading>
          <Text color="gray">This book is not on {data.profile.name}’s shelves.</Text>
          <Button asChild variant="soft" size="3">
            <Link to={`/p/${profileId}`}>Back to the shelves</Link>
          </Button>
        </Flex>
      </Card>
    );
  }

  const { book } = entry;
  const seriesText = seriesLabel(book);
  const readSeveralTimes = entry.shelf === 'READ' && entry.reads.length > 1;
  const readingAgain = entry.shelf === 'CURRENTLY_READING' && entry.reads.length > 0;
  const move = (shelf: ShelfName, reportFailure: (message: string) => void, finishedOn?: ReturnType<typeof finishVariables>) => {
    setKeptHeight(null);
    return run(
      () =>
        celebrate({ shelf, dateUnknown: finishedOn?.dateUnknown }, async () => {
          const variables = { profileId, bookId: book.id, shelf, ...finishedOn, seenRead: seenRead(entry) };
          const { data } = await client.mutate<{ addToShelf: SavedEntry }>({ mutation: ADD_TO_SHELF, variables });
          return data!.addToShelf;
        }),
      reportFailure,
    );
  };

  async function startReading(reportFailure: (message: string) => void) {
    startedHere.current = true;
    if (!(await move('CURRENTLY_READING', reportFailure))) startedHere.current = false;
  }

  function focusStartedProgress(heading: HTMLHeadingElement | null) {
    if (!heading || !startedHere.current) return;
    startedHere.current = false;
    if (document.activeElement === document.body) focusBelowHeader(heading);
  }

  async function readAgain(reportFailure: (message: string) => void) {
    setShelfAnnouncement('');
    // Or the card for the last finish would come back with the book.
    closeCelebration();
    setKeptHeight(null);
    startedHere.current = true;
    const change = { mutation: READ_AGAIN, variables: { shelfEntryId: entry!.id } };
    if (await edit(change, reportFailure)) setShelfAnnouncement(`Moved to ${SHELF_NAMES.CURRENTLY_READING}`);
    else startedHere.current = false;
  }

  async function stopReadingAgain(reportFailure: (message: string) => void) {
    setShelfAnnouncement('');
    stoppedHere.current = true;
    const change = { mutation: STOP_READING_AGAIN, variables: { shelfEntryId: entry!.id } };
    if (await edit(change, reportFailure)) setShelfAnnouncement(`Moved back to ${SHELF_NAMES.READ}`);
    else stoppedHere.current = false;
  }

  function focusReadItAgain(button: HTMLButtonElement | null) {
    if (!button || !stoppedHere.current) return;
    stoppedHere.current = false;
    if (document.activeElement === document.body) focusBelowHeader(button);
  }

  const finish = async (dateRead: string | null, reportFailure: (message: string) => void) => {
    let cardShown = false;
    const worked = await run(async () => {
      cardShown = await celebrate({ shelf: 'READ' }, async () => {
        const variables = { shelfEntryId: entry.id, dateRead };
        const { data } = await client.mutate<{ finishBook: SavedEntry }>({ mutation: FINISH_BOOK, variables });
        return data!.finishBook;
      });
    }, reportFailure);
    if (worked && !cardShown) setFinishedWithoutCard(true);
    return worked;
  };

  function closeCard() {
    closeCelebration();
    focusBelowHeader(title.current);
  }

  // The page can be scrolled up only so far, so whatever height that cannot take up stays where the card was.
  function closeCardInPlace() {
    if (!cardPlace.current) return;
    setKeptHeight(Math.max(0, cardPlace.current.offsetHeight - window.scrollY));
    closeCelebration();
  }

  return (
    <Flex direction="column" gap="5">
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      <div className="book-row">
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
            <Text as="p" size="4" color="gray">
              by {book.authors.join(', ')}
            </Text>
            {seriesText && (
              <Text as="p" size="3" color="gray">
                {seriesText}
              </Text>
            )}
            {(book.releaseYear || book.pages) && (
              <Text as="p" size="3" color="gray">
                {[book.releaseYear, book.pages && `${book.pages} pages`].filter(Boolean).join(' · ')}
              </Text>
            )}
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
          </Flex>
        </div>
      </div>
      {book.description && (
        <Text as="p" size="3">
          {book.description}
        </Text>
      )}
      {editError && <Alert>{editError}</Alert>}

      {/* One button for both, so that a refused "Start reading" keeps it when the book turns out to be Read. */}
      {entry.shelf !== 'CURRENTLY_READING' && (
        <StartButton
          key={`start-${entry.id}`}
          label={entry.shelf === 'READ' ? 'Read it again' : 'Start reading'}
          start={(reportFailure) => void (entry.shelf === 'READ' ? readAgain : startReading)(reportFailure)}
          busy={busy}
          buttonRef={entry.shelf === 'READ' ? focusReadItAgain : undefined}
        />
      )}
      {readingAgain && (
        <StopReadingAgain
          key={`stop-${entry.id}`}
          stop={(reportFailure) => void stopReadingAgain(reportFailure)}
          busy={busy}
          pageLogged={Boolean(entry.currentPage)}
        />
      )}
      {(entry.reads.length > 0 || shelfAnnouncement) && <VisuallyHidden role="status">{shelfAnnouncement}</VisuallyHidden>}

      <Grid columns={{ initial: '1', md: '2' }} gap="4">
        {entry.shelf === 'CURRENTLY_READING' && (
          <Progress key={`progress-${entry.id}`} entry={entry} edit={edit} busy={busy} headingRef={focusStartedProgress} />
        )}
        {entry.shelf === 'CURRENTLY_READING' && <Finish key={`finish-${entry.id}`} finish={finish} busy={busy} />}
        {(celebration || keptHeight !== null) && entry.shelf === 'READ' && (
          <div ref={cardPlace} className="finished-place" style={{ height: keptHeight ?? undefined }}>
            {celebration && (
              <FinishedCard
                title={book.title}
                celebration={celebration}
                next={{
                  profileId,
                  // The shelf comes newest first.
                  books: data.profile.shelf
                    .filter((other) => other.shelf === 'TO_READ')
                    .slice(0, 3)
                    .map((other) => other.book),
                }}
                onClose={closeCard}
              />
            )}
          </div>
        )}
        <Rating entry={entry} edit={edit} busy={busy} />
        <Review key={`review-${entry.id}`} entry={entry} edit={edit} busy={busy} />
        <Move
          key={`move-${entry.id}`}
          entry={entry}
          move={move}
          readAgain={(reportFailure) => void readAgain(reportFailure)}
          showReads={() => focusBelowHeader(readsList.current)}
          headingRef={moveHeading}
          busy={busy}
          answered={answered}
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
      </Grid>

      <RemoveFromShelf
        entryId={entry.id}
        title={book.title}
        readerName={data.profile.name}
        onLeavingCache={() => setRemoving(true)}
        onRemoved={() => navigate(`/p/${profileId}`)}
      />

      <Flex>
        <Button asChild variant="ghost" color="gray">
          <Link to={`/p/${profileId}`}>Back to the shelves</Link>
        </Button>
      </Flex>
    </Flex>
  );
}
