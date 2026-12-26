import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Grid, Strong, Text, TextArea, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, type MouseEvent, type Ref, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import Cover from './Cover.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion from './FinishQuestion.tsx';
import { focusBelowHeader, focusWithoutScrolling } from './focus.ts';
import { formatDate, seriesLabel } from './format.ts';
import NotFound from './NotFound.tsx';
import PageHeading from './PageHeading.tsx';
import RemoveFromShelf from './RemoveFromShelf.tsx';
import {
  ADD_TO_SHELF,
  BOOK_PAGE,
  type BookPageData,
  type BookPageEntry,
  FINISH_BOOK,
  LOG_PROGRESS,
  RATE_BOOK,
  REVIEW_BOOK,
  SET_READING_DATES,
  type ShelfName,
} from './queries.ts';
import { moveQuestion, SHELF_NAMES } from './shelfMoves.ts';
import StarButtons from './StarButtons.tsx';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { type SavedEntry, useCelebration } from './useCelebration.ts';
import { type Edit, useEdit } from './useEdit.ts';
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

function StartReading({ start, busy }: { start: (reportFailure: (message: string) => void) => void; busy: boolean }) {
  const [problem, setProblem] = useState<string | null>(null);

  function press(event: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    // Safari does not focus a button that is clicked.
    event.currentTarget.focus({ preventScroll: true });
    setProblem(null);
    start(setProblem);
  }

  return (
    <Flex direction="column" gap="3" align="start">
      {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
      <Button type="button" size="3" aria-disabled={busy} data-disabled={busy || undefined} onClick={press}>
        Start reading
      </Button>
      {problem && <Alert>{problem}</Alert>}
    </Flex>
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

// A button that was pressed may have lost focus. Anyone who has moved on keeps theirs.
function refocus(target: HTMLElement | null, pressed: Element | null) {
  if (document.activeElement === pressed || document.activeElement === document.body) focusWithoutScrolling(target);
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

const DATE_WORDS = {
  dateStarted: { label: 'Date started', name: 'Start date' },
  dateRead: { label: 'Date finished', name: 'Finish date' },
};
type DateField = keyof typeof DATE_WORDS;

// Safari does not focus a button that is clicked. A click made by the Enter key has no `detail`.
function focusClicked(event: MouseEvent<HTMLButtonElement>) {
  if (event.detail > 0) event.currentTarget.focus({ preventScroll: true });
}

function EditDates({ entry, profileId, edit, busy, onFinishDateSaved }: {
  entry: BookPageEntry;
  profileId: string;
  edit: Edit;
  busy: boolean;
  onFinishDateSaved: () => void;
}) {
  const fields: DateField[] = entry.shelf === 'READ' ? ['dateStarted', 'dateRead'] : ['dateStarted'];
  // Holds a field only once the reader types in it, so that a date changed elsewhere still shows.
  const [typed, setTyped] = useState<Partial<Record<DateField, string>>>({});
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const inputs = useRef<Partial<Record<DateField, HTMLInputElement | null>>>({});
  const { row: saveRow, hold } = useHeldPosition<HTMLDivElement>(!busy);
  const saved = (field: DateField) => entry[field] ?? '';
  const changed = fields.filter((field) => typed[field] && typed[field] !== saved(field));
  const unavailable = busy || changed.length === 0;

  async function save(changes: Partial<Record<DateField, string | null>>, pressed: Element | null) {
    const sent = fields.filter((field) => field in changes);
    const typedAtPress = typed;
    setAnnouncement('');
    setProblem(null);
    // The line under the title can grow or shrink by a line.
    hold();
    const worked = await edit(
      {
        mutation: SET_READING_DATES,
        variables: { shelfEntryId: entry.id, ...changes },
        // Every year's goal is dropped from the cache, as the finish date can leave one year for another.
        ...('dateRead' in changes && {
          update: (cache) => {
            cache.evict({ id: cache.identify({ __typename: 'Profile', id: profileId })!, fieldName: 'goal' });
            // Not after the await: the card must be gone before `useHeldPosition` measures how far the row moved.
            onFinishDateSaved();
          },
        }),
      },
      setProblem,
    );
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
    <Panel id="dates-heading" title="Edit dates">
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
                    onChange={(event) => setTyped({ ...typed, [field]: event.target.value })}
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
          <Flex ref={saveRow}>
            {/* Not `disabled`, which would drop the focus of whoever just pressed it. */}
            <Button type="submit" size="3" aria-disabled={unavailable} data-disabled={unavailable || undefined} onClick={focusClicked}>
              {fields.length > 1 ? 'Save dates' : 'Save date'}
            </Button>
          </Flex>
        </Flex>
      </form>
      {problem && <Alert>{problem}</Alert>}
      <VisuallyHidden role="status">{announcement}</VisuallyHidden>
    </Panel>
  );
}

function Move({ entry, move, busy }: {
  entry: BookPageEntry;
  move: (shelf: ShelfName, reportFailure: (message: string) => void, finishedOn?: ReturnType<typeof finishVariables>) => void;
  busy: boolean;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [confirming, setConfirming] = useState<ShelfName | null>(null);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const moveButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const moveButton = useRef<HTMLButtonElement>(null);
  const { row: shelfButtons, hold } = useHeldPosition<HTMLDivElement>(!busy);
  const question = confirming && moveQuestion(entry.shelf, confirming, entry);

  useEffect(() => {
    if (confirming) focusBelowHeader(moveButton.current);
  }, [confirming]);

  // "Start reading" moves the book from outside this panel, which may still be asking or refusing.
  const [shelfBefore, setShelfBefore] = useState(entry.shelf);
  if (entry.shelf !== shelfBefore) {
    setShelfBefore(entry.shelf);
    setAsking(false);
    setConfirming(null);
    setProblem(null);
  }

  function choose(shelf: ShelfName) {
    setProblem(null);
    if (shelf === 'READ') return setAsking(true);
    setAsking(false);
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
    moveButtons.current[confirming ?? 'READ']?.focus();
    setAsking(false);
    setConfirming(null);
  }

  return (
    <Panel id="move-heading" title="Move to">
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
        <Flex direction="column" gap="2">
          <Text size="3" role="status">
            {question}
          </Text>
          <Flex gap="2">
            <Button
              ref={moveButton}
              type="button"
              size="3"
              className="below-header"
              disabled={busy}
              onClick={() => moveBack(confirming)}
            >
              Move it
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
  const move = (shelf: ShelfName, reportFailure: (message: string) => void, finishedOn?: ReturnType<typeof finishVariables>) => {
    setKeptHeight(null);
    return run(
      () =>
        celebrate({ shelf, dateUnknown: finishedOn?.dateUnknown }, async () => {
          const variables = { profileId, bookId: book.id, shelf, ...finishedOn };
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
              {entry.shelf !== 'TO_READ' && entry.dateStarted && <> · Started {formatDate(entry.dateStarted)}</>}
              {entry.shelf === 'READ' && entry.dateRead && <> · Finished {formatDate(entry.dateRead)}</>}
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

      {entry.shelf === 'TO_READ' && (
        <StartReading key={`start-${entry.id}`} start={(reportFailure) => void startReading(reportFailure)} busy={busy} />
      )}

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
        <Move key={`move-${entry.id}`} entry={entry} move={move} busy={busy} />
        {/* After "Move to", so that moving a book to Read does not push that panel down. */}
        {/* Keyed by the shelf too, so that nothing typed for a field that was hidden comes back. */}
        {entry.shelf !== 'TO_READ' && (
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
