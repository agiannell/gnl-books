import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Grid, Heading, Strong, Text, TextArea, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import Cover from './Cover.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion from './FinishQuestion.tsx';
import { formatDate, seriesLabel } from './format.ts';
import NotFound from './NotFound.tsx';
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
  SET_DATE_READ,
  type ShelfName,
} from './queries.ts';
import StarButtons from './StarButtons.tsx';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { type SavedEntry, useCelebration } from './useCelebration.ts';
import { type Edit, useEdit } from './useEdit.ts';

const SHELF_LABELS: Record<ShelfName, string> = {
  TO_READ: 'Want to read',
  CURRENTLY_READING: 'Reading now',
  READ: 'Read',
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

function Progress({ entry, edit, busy }: { entry: BookPageEntry; edit: Edit; busy: boolean }) {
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
    <Panel id="progress-heading" title="Progress">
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
    // No date means today, in the family's time zone: the API works that out.
    const worked = await finish(date || null, setProblem);
    // The button that was pressed lost focus when it was disabled.
    if (!worked) input.current?.focus();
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

function FinishDate({ entry, profileId, edit, busy }: { entry: BookPageEntry; profileId: string; edit: Edit; busy: boolean }) {
  const saved = entry.dateRead ?? '';
  // Null until the reader types, so that a date changed elsewhere still shows.
  const [typed, setTyped] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const date = typed ?? saved;

  async function save(dateRead: string | null) {
    setAnnouncement('');
    setProblem(null);
    const worked = await edit(
      {
        mutation: SET_DATE_READ,
        variables: { shelfEntryId: entry.id, dateRead },
        // Every year's goal is dropped from the cache, as the date can leave one year for another.
        update: (cache) => void cache.evict({ id: cache.identify({ __typename: 'Profile', id: profileId })!, fieldName: 'goal' }),
      },
      setProblem,
    );
    // The button that was pressed lost focus when it was disabled, or is gone.
    input.current?.focus();
    if (!worked) return;
    setTyped(null);
    setAnnouncement(dateRead ? 'Finish date saved' : 'Finish date cleared');
  }

  return (
    <Panel id="finish-date-heading" title="Finish date">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save(date);
        }}
      >
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 10rem' }}>
            <Field label="Date finished">
              <TextField.Root ref={input} size="3" type="date" value={date} onChange={(event) => setTyped(event.target.value)} />
            </Field>
          </div>
          <Button type="submit" size="3" disabled={busy || !date || date === saved}>
            Save date
          </Button>
          {saved && (
            <Button type="button" size="3" variant="soft" color="gray" disabled={busy} onClick={() => void save(null)}>
              I don’t remember
            </Button>
          )}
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
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const readButton = useRef<HTMLButtonElement>(null);
  const shelfButtons = useRef<HTMLDivElement>(null);

  function choose(shelf: ShelfName) {
    setProblem(null);
    if (shelf === 'READ' && entry.shelf !== 'CURRENTLY_READING' && !entry.dateRead) return setAsking(true);
    setAsking(false);
    // The pressed button is about to be disabled; a refused save must not leave focus on the page's top.
    shelfButtons.current?.focus({ preventScroll: true });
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
    readButton.current?.focus();
    setAsking(false);
  }

  return (
    <Panel id="move-heading" title="Move to">
      <Flex gap="2" wrap="wrap" ref={shelfButtons} role="group" aria-labelledby="move-heading" tabIndex={-1}>
        {(Object.keys(SHELF_LABELS) as ShelfName[])
          .filter((shelf) => shelf !== entry.shelf)
          .map((shelf) => (
            <Button
              key={shelf}
              ref={shelf === 'READ' ? readButton : undefined}
              type="button"
              variant="soft"
              disabled={busy}
              onClick={() => choose(shelf)}
            >
              {SHELF_LABELS[shelf]}
            </Button>
          ))}
      </Flex>
      {asking && entry.shelf !== 'READ' && (
        <FinishQuestion firstChoice={firstChoice} disabled={busy} onAnswer={finish} onCancel={cancel} />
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

  if (error) return <ErrorAlert error={error} onRetry={refetch} />;
  if (loading || !data) return <Loading />;
  if (!data.profile) return <NotFound />;

  const entry = data.profile.shelf.find((e) => e.book.id === bookId);
  if (!entry) {
    return (
      <Card size="4" className="centered-card">
        <Flex direction="column" gap="3" align="start">
          <Heading as="h1" size="6">
            Book not found
          </Heading>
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
  const move = (shelf: ShelfName, reportFailure: (message: string) => void, finishedOn?: ReturnType<typeof finishVariables>) =>
    void run(
      () =>
        celebrate({ shelf, dateUnknown: finishedOn?.dateUnknown }, async () => {
          const variables = { profileId, bookId: book.id, shelf, ...finishedOn };
          const { data } = await client.mutate<{ addToShelf: SavedEntry }>({ mutation: ADD_TO_SHELF, variables });
          return data!.addToShelf;
        }),
      reportFailure,
    );
  const finish = (dateRead: string | null, reportFailure: (message: string) => void) =>
    run(
      () =>
        celebrate({ shelf: 'READ' }, async () => {
          const variables = { shelfEntryId: entry.id, dateRead };
          const { data } = await client.mutate<{ finishBook: SavedEntry }>({ mutation: FINISH_BOOK, variables });
          return data!.finishBook;
        }),
      reportFailure,
    );

  function closeCard() {
    closeCelebration();
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <Flex direction="column" gap="5">
      <div className="book-row">
        <Cover url={book.coverUrl} size="lg" />
        <div className="book-body">
          <Flex direction="column" gap="2">
            <Heading as="h1" size={{ initial: '6', sm: '8' }} ref={title} tabIndex={-1} className="below-header">
              {book.title}
            </Heading>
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
              On {data.profile.name}’s shelf: <Strong>{SHELF_LABELS[entry.shelf]}</Strong>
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

      <Grid columns={{ initial: '1', md: '2' }} gap="4">
        {entry.shelf !== 'READ' && <Progress key={`progress-${entry.id}`} entry={entry} edit={edit} busy={busy} />}
        {entry.shelf !== 'READ' && <Finish key={`finish-${entry.id}`} finish={finish} busy={busy} />}
        {celebration && entry.shelf === 'READ' && (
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
        <Rating entry={entry} edit={edit} busy={busy} />
        <Review key={`review-${entry.id}`} entry={entry} edit={edit} busy={busy} />
        <Move key={`move-${entry.id}`} entry={entry} move={move} busy={busy} />
        {/* After "Move to", so that moving a book to Read does not push that panel down. */}
        {entry.shelf === 'READ' && (
          <FinishDate key={`date-${entry.id}`} entry={entry} profileId={profileId} edit={edit} busy={busy} />
        )}
      </Grid>

      <RemoveFromShelf
        entryId={entry.id}
        title={book.title}
        readerName={data.profile.name}
        // The shelves ask the API again on every visit and show "Loading…" until it answers, so the book
        // is not on them for a moment after it is gone, and this page's own copy is never touched.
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
