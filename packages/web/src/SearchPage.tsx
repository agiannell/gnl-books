import { useApolloClient, useQuery } from '@apollo/client/react';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Heading, Strong, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import Cover from './Cover.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion from './FinishQuestion.tsx';
import { seriesLabel } from './format.ts';
import NotFound from './NotFound.tsx';
import {
  ADD_TO_SHELF,
  IMPORT_BOOK,
  SEARCH_BOOKS,
  SEARCH_SHELF,
  type SearchHit,
  type SearchShelfData,
  type ShelfName,
} from './queries.ts';
import { moveQuestion, SHELF_NAMES } from './shelfMoves.ts';
import { describeError } from './errors.ts';
import { Alert, Field, Loading, Status, TextLink } from './ui.tsx';
import { type SavedEntry, useCelebration } from './useCelebration.ts';

// Matches the API's limit on a search.
const MAX_QUERY_LENGTH = 200;

const SHELF_BUTTONS: { shelf: ShelfName; label: string }[] = [
  { shelf: 'TO_READ', label: 'Want to read' },
  { shelf: 'CURRENTLY_READING', label: 'Reading now' },
  { shelf: 'READ', label: 'Already read' },
];

/** What happened the last time a button on this hit was pressed. */
type Outcome = { kind: 'adding' } | { kind: 'added'; text: string } | { kind: 'failed'; message: string };

type Shelved = { shelf: ShelfName; dateRead: string | null };

type Pending = { kind: 'move'; shelf: ShelfName; question: string } | { kind: 'finish' };

interface HitProps {
  hit: SearchHit;
  profileId: string;
  readerName: string;
  shelved: Shelved | undefined;
  firstChoice: FinishChoice;
  onChoice: (choice: FinishChoice) => void;
  // Until the server has answered, "not on the shelf" cannot be told apart from "not checked yet",
  // and adding a book that is already shelved would move it without asking.
  shelfLoaded: boolean;
  reloadShelf: () => void;
}

function Hit({ hit, profileId, readerName, shelved, firstChoice, onChoice, shelfLoaded, reloadShelf }: HitProps) {
  const client = useApolloClient();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Set once this page shelves the book: the shelf query is not refetched, so it misses new entries.
  const [added, setAdded] = useState<Shelved | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId);
  const shelfButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const current = added ?? shelved;
  const currentShelf = current?.shelf;
  const seriesText = seriesLabel(hit);

  useEffect(() => {
    if (pending?.kind === 'move') moveButton.current?.focus();
  }, [pending]);

  function choose(shelf: ShelfName) {
    if (shelf === 'READ' && currentShelf !== 'CURRENTLY_READING' && !current?.dateRead) {
      setOutcome(null);
      return setPending({ kind: 'finish' });
    }
    const question = currentShelf ? moveQuestion(currentShelf, shelf) : null;
    if (question) setPending({ kind: 'move', shelf, question });
    else void add(shelf);
  }

  function cancel() {
    if (pending) shelfButtons.current[pending.kind === 'move' ? pending.shelf : 'READ']?.focus();
    setPending(null);
  }

  function finish(answer: FinishAnswer) {
    onChoice(answer.choice);
    void add('READ', finishVariables(answer));
  }

  async function add(shelf: ShelfName, finishedOn: ReturnType<typeof finishVariables> = {}) {
    if (!hit.sourceId) return;
    const done = `${currentShelf ? 'Moved' : 'Added'} to ${SHELF_NAMES[shelf]}`;
    // The button that was pressed is about to be disabled or removed; keep focus on this book.
    card.current?.focus();
    setPending(null);
    setOutcome({ kind: 'adding' });
    try {
      // Importing the same book twice returns the same id, so retrying is safe.
      const imported = await client.mutate<{ importBook: { id: string } }>({
        mutation: IMPORT_BOOK,
        variables: { sourceId: hit.sourceId },
      });
      const bookId = imported.data?.importBook.id;
      if (!bookId) throw new Error('The book could not be saved');
      const celebrating = await celebrate({ shelf, dateUnknown: finishedOn.dateUnknown }, async () => {
        const saved = await client.mutate<{ addToShelf: SavedEntry }>({
          mutation: ADD_TO_SHELF,
          variables: { profileId, bookId, shelf, ...finishedOn },
        });
        setAdded({ shelf, dateRead: saved.data!.addToShelf.dateRead });
        return saved.data!.addToShelf;
      });
      setOutcome(celebrating ? null : { kind: 'added', text: done });
    } catch (error) {
      setOutcome({ kind: 'failed', message: describeError(error) });
      // The save may have reached the server even though the reply did not.
      reloadShelf();
    }
  }

  return (
    <li>
      <Card size="2" ref={card} tabIndex={-1}>
        <div className="book-row">
          <Cover url={hit.coverUrl} />
          <div className="book-body">
            <Flex direction="column" gap="1">
              <Text as="div" size="4" ref={title} tabIndex={-1} className="below-header">
                <Strong>{hit.title}</Strong>
              </Text>
              <Text as="div" size="2" color="gray">
                by {hit.authors.join(', ')}
              </Text>
              {seriesText && (
                <Text as="div" size="2" color="gray">
                  {seriesText}
                </Text>
              )}
              {(hit.releaseYear || hit.pages) && (
                <Text as="div" size="2" color="gray">
                  {[hit.releaseYear, hit.pages && `${hit.pages} pages`].filter(Boolean).join(' · ')}
                </Text>
              )}
              {currentShelf && (
                <Text as="div" size="2">
                  On {readerName}’s shelf: <Strong>{SHELF_NAMES[currentShelf]}</Strong>
                </Text>
              )}
              <Flex gap="2" wrap="wrap" mt="2">
                {SHELF_BUTTONS.map(({ shelf, label }) => (
                  <Button
                    key={shelf}
                    ref={(button) => {
                      shelfButtons.current[shelf] = button;
                    }}
                    type="button"
                    size="2"
                    variant="soft"
                    disabled={!hit.sourceId || !shelfLoaded || outcome?.kind === 'adding' || shelf === currentShelf}
                    onClick={() => choose(shelf)}
                  >
                    {label}
                  </Button>
                ))}
              </Flex>
              {pending?.kind === 'move' && (
                <Flex direction="column" gap="2" mt="2">
                  <Text size="2" role="status">
                    {pending.question}
                  </Text>
                  <Flex gap="2">
                    <Button
                      ref={moveButton}
                      type="button"
                      size="2"
                      disabled={outcome?.kind === 'adding'}
                      onClick={() => void add(pending.shelf)}
                    >
                      Move it
                    </Button>
                    <Button type="button" size="2" variant="soft" color="gray" onClick={cancel}>
                      Cancel
                    </Button>
                  </Flex>
                </Flex>
              )}
              {pending?.kind === 'finish' && <FinishQuestion firstChoice={firstChoice} onAnswer={finish} onCancel={cancel} />}
              {outcome?.kind === 'adding' && <Loading>Adding…</Loading>}
              {outcome?.kind === 'added' && <Status>{outcome.text}</Status>}
              {outcome?.kind === 'failed' && <Alert>{outcome.message}</Alert>}
            </Flex>
          </div>
        </div>
        {/* Below the row, not beside the cover, where a phone leaves it too narrow. */}
        {celebration && (
          <Flex direction="column" mt="3">
            <FinishedCard
              title={hit.title}
              celebration={celebration}
              onClose={() => {
                closeCelebration();
                title.current?.focus({ preventScroll: true });
                title.current?.scrollIntoView({ block: 'nearest' });
              }}
            />
          </Flex>
        )}
      </Card>
    </li>
  );
}

/** Looks books up in the catalog and puts the one a reader picks on their shelf. */
export default function SearchPage() {
  const { profileId = '' } = useParams();
  const client = useApolloClient();
  const [text, setText] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  // Null until a search has run, so "no results" is not shown before anyone has searched.
  const [hits, setHits] = useState<{ query: string; books: SearchHit[] } | null>(null);
  const shelfQuery = useQuery<SearchShelfData>(SEARCH_SHELF, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });
  const reader = shelfQuery.data?.profile;
  // Not loaded while a cached copy is showing: it can miss books shelved since it was cached.
  const shelfLoaded = Boolean(reader) && !shelfQuery.loading && !shelfQuery.error;
  const shelfBySourceId = useMemo(() => {
    const shelves = new Map<string, Shelved>();
    for (const entry of reader?.shelf ?? []) {
      if (entry.book.sourceId) shelves.set(entry.book.sourceId, entry);
    }
    return shelves;
  }, [reader]);

  // A failed reload shows through shelfQuery.error, so the rejected promise has nothing more to say.
  const reloadShelf = () => void shelfQuery.refetch().catch(() => undefined);

  async function search(event: FormEvent) {
    event.preventDefault();
    const query = text.trim();
    if (!query || searching) return;
    setSearching(true);
    setError(null);
    try {
      // Always ask the catalog: a second search for the same words should not be answered from a cache.
      const result = await client.query<{ searchBooks: SearchHit[] }>({
        query: SEARCH_BOOKS,
        variables: { query },
        fetchPolicy: 'network-only',
      });
      setHits({ query, books: result.data?.searchBooks ?? [] });
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSearching(false);
    }
  }

  // The API answers null for another family's id and for a malformed one alike.
  if (shelfQuery.data && !shelfQuery.data.profile) return <NotFound />;

  return (
    <Flex direction="column" gap="5">
      <Heading as="h1" size={{ initial: '7', sm: '8' }}>
        Find a book
      </Heading>
      <form onSubmit={(event) => void search(event)}>
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 16rem' }}>
            <Field label="Title, author or ISBN">
              <TextField.Root
                size="3"
                value={text}
                maxLength={MAX_QUERY_LENGTH}
                onChange={(event) => setText(event.target.value)}
              >
                <TextField.Slot>
                  <MagnifyingGlassIcon aria-hidden="true" />
                </TextField.Slot>
              </TextField.Root>
            </Field>
          </div>
          <Button type="submit" size="3" disabled={searching || !text.trim()}>
            Search
          </Button>
        </Flex>
      </form>
      {shelfQuery.error && (
        <Flex direction="column" gap="2" align="start">
          <Alert>Couldn’t load this reader’s shelf, so books can’t be added until it loads.</Alert>
          <Button type="button" variant="soft" onClick={reloadShelf}>
            Try again
          </Button>
        </Flex>
      )}
      {searching && <Loading>Searching…</Loading>}
      {error && <Alert>{error}</Alert>}
      {hits &&
        !searching &&
        (hits.books.length === 0 ? (
          <Text color="gray">No books found for “{hits.query}”.</Text>
        ) : (
          <ul className="card-list">
            {hits.books.map((hit) => (
              <Hit
                key={hit.sourceId ?? hit.title}
                hit={hit}
                profileId={profileId}
                readerName={reader?.name ?? 'this reader'}
                shelved={hit.sourceId ? shelfBySourceId.get(hit.sourceId) : undefined}
                firstChoice={firstChoice}
                onChoice={setFirstChoice}
                shelfLoaded={shelfLoaded}
                reloadShelf={reloadShelf}
              />
            ))}
          </ul>
        ))}
      <Text>
        Can’t find it? <TextLink to={`/p/${profileId}/add`}>Add it yourself</TextLink>
      </Text>
      <Flex>
        <Button asChild variant="ghost" color="gray">
          <Link to={`/p/${profileId}`}>Back to the shelves</Link>
        </Button>
      </Flex>
    </Flex>
  );
}
