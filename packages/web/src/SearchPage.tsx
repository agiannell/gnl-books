import { useApolloClient, useQuery } from '@apollo/client/react';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Heading, Strong, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import Cover from './Cover.tsx';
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
import { Alert, Field, Loading, Status, TextLink } from './ui.tsx';

// Matches the API's limit on a search.
const MAX_QUERY_LENGTH = 200;

const SHELF_BUTTONS: { shelf: ShelfName; label: string }[] = [
  { shelf: 'TO_READ', label: 'Want to read' },
  { shelf: 'CURRENTLY_READING', label: 'Reading now' },
  { shelf: 'READ', label: 'Already read' },
];

/** What happened the last time a button on this hit was pressed. */
type Outcome = { kind: 'adding' } | { kind: 'added'; text: string } | { kind: 'failed'; message: string };

interface HitProps {
  hit: SearchHit;
  profileId: string;
  readerName: string;
  shelvedOn: ShelfName | undefined;
  // Until the server has answered, "not on the shelf" cannot be told apart from "not checked yet",
  // and adding a book that is already shelved would move it without asking.
  shelfLoaded: boolean;
  reloadShelf: () => void;
}

function Hit({ hit, profileId, readerName, shelvedOn, shelfLoaded, reloadShelf }: HitProps) {
  const client = useApolloClient();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Set once this page shelves the book: the shelf query is not refetched, so it misses new entries.
  const [addedTo, setAddedTo] = useState<ShelfName | null>(null);
  const [confirming, setConfirming] = useState<{ shelf: ShelfName; question: string } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const moveButton = useRef<HTMLButtonElement>(null);
  const shelfButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const currentShelf = addedTo ?? shelvedOn;
  const seriesText = seriesLabel(hit);

  useEffect(() => {
    if (confirming) moveButton.current?.focus();
  }, [confirming]);

  function choose(shelf: ShelfName) {
    const question = currentShelf ? moveQuestion(currentShelf, shelf) : null;
    if (question) setConfirming({ shelf, question });
    else void add(shelf);
  }

  function cancel() {
    if (confirming) shelfButtons.current[confirming.shelf]?.focus();
    setConfirming(null);
  }

  async function add(shelf: ShelfName) {
    if (!hit.sourceId) return;
    const done = `${currentShelf ? 'Moved' : 'Added'} to ${SHELF_NAMES[shelf]}`;
    // The button that was pressed is about to be disabled or removed; keep focus on this book.
    card.current?.focus();
    setConfirming(null);
    setOutcome({ kind: 'adding' });
    try {
      // Importing the same book twice returns the same id, so retrying is safe.
      const imported = await client.mutate<{ importBook: { id: string } }>({
        mutation: IMPORT_BOOK,
        variables: { sourceId: hit.sourceId },
      });
      const bookId = imported.data?.importBook.id;
      if (!bookId) throw new Error('The book could not be saved');
      await client.mutate({
        mutation: ADD_TO_SHELF,
        variables: { profileId, bookId, shelf },
      });
      setAddedTo(shelf);
      setOutcome({ kind: 'added', text: done });
    } catch (error) {
      setOutcome({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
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
              <Text as="div" size="4">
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
              {confirming && (
                <Flex direction="column" gap="2" mt="2">
                  <Text size="2" role="status">
                    {confirming.question}
                  </Text>
                  <Flex gap="2">
                    <Button
                      ref={moveButton}
                      type="button"
                      size="2"
                      disabled={outcome?.kind === 'adding'}
                      onClick={() => void add(confirming.shelf)}
                    >
                      Move it
                    </Button>
                    <Button type="button" size="2" variant="soft" color="gray" onClick={cancel}>
                      Cancel
                    </Button>
                  </Flex>
                </Flex>
              )}
              {outcome?.kind === 'adding' && <Loading>Adding…</Loading>}
              {outcome?.kind === 'added' && <Status>{outcome.text}</Status>}
              {outcome?.kind === 'failed' && <Alert>Something went wrong: {outcome.message}</Alert>}
            </Flex>
          </div>
        </div>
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
    const shelves = new Map<string, ShelfName>();
    for (const entry of reader?.shelf ?? []) {
      if (entry.book.sourceId) shelves.set(entry.book.sourceId, entry.shelf);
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
      setError(e instanceof Error ? e.message : String(e));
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
      {error && <Alert>Something went wrong: {error}</Alert>}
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
                shelvedOn={hit.sourceId ? shelfBySourceId.get(hit.sourceId) : undefined}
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
