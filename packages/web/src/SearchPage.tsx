import type { ApolloCache } from '@apollo/client';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { MAX_SEARCH_CHARACTERS } from '@gnl-books/limits';
import { MagnifyingGlassIcon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Strong, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { NEVER_REREAD } from './apollo.ts';
import BackLink from './BackLink.tsx';
import Cover from './Cover.tsx';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion, { type RefusedDate } from './FinishQuestion.tsx';
import { focusWithoutScrolling } from './focus.ts';
import { seriesLabel } from './format.ts';
import { makeMove } from './moveMade.ts';
import NotFound from './NotFound.tsx';
import PageHeading from './PageHeading.tsx';
import { dateRefusedAsFuture } from './partialDateEntry.ts';
import {
  AddToShelfDocument,
  ImportBookDocument,
  SearchBooksDocument,
  type SearchBooksQuery,
  SearchShelfDocument,
  type SearchShelfQuery,
} from './queries.generated.ts';
import Question from './Question.tsx';
import { idOfShelvedBook } from './shelvedBook.ts';
import { keptOnReadNotice, moveQuestion, READING_ORDER, seenRead, SHELF_NAMES, type ShelfName } from './shelfMoves.ts';
import { describeError } from './errors.ts';
import { turnsFor } from './turns.ts';
import { Alert, Field, FocusKeepingButton, Loading, Status, TextLink } from './ui.tsx';
import UndoLine from './UndoLine.tsx';
import { useCelebration } from './useCelebration.ts';
import { useEdit } from './useEdit.ts';
import { undoneMessage, useUndo } from './useUndo.ts';
import YearAndPages from './YearAndPages.tsx';

/** A catalog hit from the search. `sourceId` is the catalog's id, not ours. */
type SearchHit = SearchBooksQuery['searchBooks'][number];

function searchedWords(param: string | null): string {
  const words = param?.trim() ?? '';
  return words.length <= MAX_SEARCH_CHARACTERS ? words : '';
}

// Going back shows the cached shelf first, and a mutation does not add a new entry to it.
function keepOnCachedShelf(cache: ApolloCache, profileId: string, entry: CachedShelfEntry) {
  cache.updateQuery({ query: SearchShelfDocument, variables: { id: profileId } }, (cached) => {
    if (!cached?.profile) return;
    const others = cached.profile.shelf.filter((other) => other.id !== entry.id);
    // First, as the API lists the latest change first.
    return { profile: { ...cached.profile, shelf: [entry, ...others] } };
  });
}

type Outcome = { kind: 'added'; shelf: ShelfName; text: string } | { kind: 'failed'; message: string };

type CachedShelfEntry = NonNullable<SearchShelfQuery['profile']>['shelf'][number];

type Pending =
  | { kind: 'move'; shelf: ShelfName; question: string }
  | { kind: 'kept'; shelf: ShelfName; notice: string; bookId: string }
  | { kind: 'finish'; refused?: RefusedDate };

interface HitProps {
  hit: SearchHit;
  profileId: string;
  readerName: string;
  shelved: CachedShelfEntry | undefined;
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
  const [pending, setPending] = useState<Pending | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const bookLink = useRef<HTMLAnchorElement>(null);
  const title = useRef<HTMLDivElement>(null);
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId);
  const shelfButtons = useRef<Partial<Record<ShelfName, HTMLButtonElement | null>>>({});
  const inTurn = turnsFor(client);
  const { run: runUndo } = useEdit(inTurn);
  const undo = useUndo(profileId, runUndo);
  // Apart from Undo's, as importing a book must not take a turn.
  const { run: runAdd, busy: adding } = useEdit();
  const cardPlace = useRef<HTMLDivElement>(null);
  const [keptHeight, setKeptHeight] = useState<number | null>(null);
  const currentShelf = shelved?.shelf;
  const seriesText = seriesLabel(hit);
  const titleId = useId();
  const buttonsWordsId = useId();

  // A question asked about the book as it was on the shelf must not be answered once that has changed.
  const onShelfNow = shelved && `${shelved.shelf} ${shelved.dateRead} ${shelved.readCount}`;
  const [onShelfBefore, setOnShelfBefore] = useState(onShelfNow);
  const [closedUnderReader, setClosedUnderReader] = useState(0);
  if (onShelfNow !== onShelfBefore) {
    setOnShelfBefore(onShelfNow);
    if (pending && pending.kind !== 'finish') {
      setPending(null);
      setClosedUnderReader((times) => times + 1);
    }
  }

  useEffect(() => {
    if (!closedUnderReader) return;
    if (document.activeElement === document.body) card.current?.focus({ preventScroll: true });
  }, [closedUnderReader]);

  useEffect(() => {
    if (pending?.kind === 'kept') bookLink.current?.focus();
  }, [pending]);

  const isShelfButton = (element: Element | null) =>
    Object.values(shelfButtons.current).some((button) => button === element);

  // An answer or a reload can disable the button that has the focus, at no one moment in `add`.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (isShelfButton(focused) && focused!.matches(':disabled')) focusWithoutScrolling(card.current);
  });

  const moveQuestionFor = (shelf: ShelfName) =>
    shelved && !keptOnReadNotice(shelved.shelf, shelf, shelved.readCount)
      ? moveQuestion(shelved.shelf, shelf, shelved)
      : null;

  function choose(shelf: ShelfName) {
    if (shelf === 'READ' && currentShelf !== 'CURRENTLY_READING') {
      // Asking is not yet a change, so a message with an Undo, or with why it failed, stays.
      if (!undo.available && !undo.problem) setOutcome(null);
      return setPending({ kind: 'finish' });
    }
    const notice = shelved ? keptOnReadNotice(shelved.shelf, shelf, shelved.readCount) : null;
    if (notice) return setPending({ kind: 'kept', shelf, notice, bookId: idOfShelvedBook(shelved!.book) });
    const question = moveQuestionFor(shelf);
    if (question) setPending({ kind: 'move', shelf, question });
    else void add(shelf);
  }

  function cancel() {
    if (pending) shelfButtons.current[pending.kind === 'finish' ? 'READ' : pending.shelf]?.focus();
    setPending(null);
  }

  function finish(answer: FinishAnswer) {
    onChoice(answer.choice);
    void add('READ', finishVariables(answer));
  }

  async function add(shelf: ShelfName, finishedOn: ReturnType<typeof finishVariables> = {}) {
    const { sourceId } = hit;
    if (!sourceId) return;
    const done = `${currentShelf ? 'Moved' : 'Added'} to ${SHELF_NAMES[shelf]}`;
    // The button that was pressed is about to be disabled or removed; keep focus on this book.
    card.current?.focus();
    setPending(null);
    setOutcome(null);
    setKeptHeight(null);
    undo.forget();
    await runAdd(
      async (change) => {
        // Importing the same book twice returns the same id, so retrying is safe.
        const imported = await client.mutate({ mutation: ImportBookDocument, variables: { sourceId } });
        const bookId = imported.data?.importBook.id;
        if (!bookId) throw new Error('The book could not be saved');
        let undoable = false;
        const celebrating = await celebrate({ shelf, dateUnknown: finishedOn.dateUnknown }, () =>
          inTurn(async () => {
            const { saved, made } = await makeMove(client, profileId, bookId, async () => {
              const { data } = await client.mutate({
                mutation: AddToShelfDocument,
                variables: { profileId, bookId, shelf, ...finishedOn, seenRead: seenRead(shelved) },
              });
              keepOnCachedShelf(client.cache, profileId, data!.addToShelf);
              return data!.addToShelf;
            });
            undo.offerUndo(made, change);
            undoable = made !== null;
            return saved;
          }),
        );
        setOutcome(celebrating && !undoable ? null : { kind: 'added', shelf, text: done });
      },
      (message) => {
        if (finishedOn.dateRead && dateRefusedAsFuture(message)) {
          const focused = document.activeElement;
          const takeFocus = focused === card.current || focused === document.body || isShelfButton(focused);
          setPending({ kind: 'finish', refused: { dateRead: finishedOn.dateRead, message, takeFocus } });
        } else {
          setOutcome({ kind: 'failed', message });
        }
        // The save may have reached the server even though the reply did not.
        reloadShelf();
      },
    );
  }

  const added = outcome?.kind === 'added' ? outcome : null;
  const moveMessage =
    added && undo.offered && shelved?.shelf === (undo.undone ?? added.shelf)
      ? undo.undone
        ? undoneMessage(undo.undone)
        : added.text
      : null;

  // The card goes as its move is undone, and nothing may slide into its place under a second press.
  async function undoFromCard() {
    setKeptHeight(cardPlace.current?.offsetHeight ?? null);
    const worked = await undo.undo();
    if (worked === null) return;
    if (worked) closeCelebration();
    else setKeptHeight(null);
  }

  const moveLine = (
    <UndoLine
      message={moveMessage}
      undo={undo.offered ? undo : null}
      onPress={celebration ? () => void undoFromCard() : undefined}
    />
  );
  const showsCardPlace = celebration !== null || keptHeight !== null;

  return (
    <li>
      <Card size="2" ref={card} tabIndex={-1}>
        <div className="book-row">
          <Cover url={hit.coverUrl} />
          <div className="book-body">
            <Flex direction="column" gap="1">
              <Text as="div" size="4" id={titleId} ref={title} tabIndex={-1} className="below-header">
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
              <YearAndPages releaseYear={hit.releaseYear} pages={hit.pages} as="div" size="2" />
              {shelved && (
                <Text as="div" size="2">
                  On {readerName}’s shelf: <Strong>{SHELF_NAMES[shelved.shelf]}</Strong>
                  {pending?.kind !== 'kept' && (
                    <>
                      {' · '}
                      <TextLink
                        to={`/p/${profileId}/book/${shelved.book.id}`}
                        aria-label={`Open the book: ${hit.title}`}
                      >
                        Open the book
                      </TextLink>
                    </>
                  )}
                </Text>
              )}
              <Flex direction="column" gap="1" mt="2">
                <Text as="div" size="2" color="gray" id={buttonsWordsId}>
                  {shelved ? 'Move to' : 'Add to shelf'}
                </Text>
                <Flex gap="2" wrap="wrap" role="group" aria-labelledby={`${buttonsWordsId} ${titleId}`}>
                  {READING_ORDER.map((shelf) => (
                    <FocusKeepingButton
                      key={shelf}
                      ref={(button) => {
                        shelfButtons.current[shelf] = button;
                      }}
                      type="button"
                      size="2"
                      variant="soft"
                      highContrast
                      disabled={!hit.sourceId || !shelfLoaded || shelf === currentShelf}
                      aria-expanded={
                        moveQuestionFor(shelf) ? pending?.kind === 'move' && pending.shelf === shelf : undefined
                      }
                      // While undoing, the shelf on screen may be the one being undone.
                      unavailable={adding || undo.undoing}
                      onClick={() => {
                        if (pending?.kind === 'move' && pending.shelf === shelf) cancel();
                        else choose(shelf);
                      }}
                    >
                      {shelf === 'READ' && currentShelf === 'CURRENTLY_READING' ? 'Finished' : SHELF_NAMES[shelf]}
                    </FocusKeepingButton>
                  ))}
                </Flex>
              </Flex>
              {pending?.kind === 'move' && (
                <Flex direction="column" mt="2">
                  <Question
                    key={pending.shelf}
                    question={pending.question}
                    yes="Move it"
                    no="Cancel"
                    yesUnavailable={undo.undoing}
                    onYes={() => void add(pending.shelf)}
                    onNo={cancel}
                  />
                </Flex>
              )}
              {pending?.kind === 'kept' && (
                <Flex direction="column" gap="2" mt="2" align="start">
                  <Text size="2" role="status">
                    {pending.notice}
                  </Text>
                  <Flex gap="3" align="center">
                    <Button asChild size="2">
                      <Link ref={bookLink} to={`/p/${profileId}/book/${pending.bookId}`}>
                        Open the book
                      </Link>
                    </Button>
                    <Button type="button" size="2" variant="soft" color="gray" onClick={cancel}>
                      Cancel
                    </Button>
                  </Flex>
                </Flex>
              )}
              {adding && <Loading>Adding…</Loading>}
              {!showsCardPlace && undo.offered && moveLine}
              {added && !undo.offered && !celebration && <Status>{added.text}</Status>}
              {outcome?.kind === 'failed' && <Alert>{outcome.message}</Alert>}
            </Flex>
          </div>
        </div>
        {/* These go below the row, not beside the cover, where a phone leaves them too narrow. */}
        {pending?.kind === 'finish' && (
          <Flex direction="column" mt="3">
            <FinishQuestion
              firstChoice={firstChoice}
              refused={pending.refused}
              unavailable={undo.undoing}
              onAnswer={finish}
              onCancel={cancel}
            />
          </Flex>
        )}
        {showsCardPlace && (
          <Flex
            ref={cardPlace}
            className="kept-place"
            direction="column"
            mt="3"
            style={{ height: keptHeight ?? undefined }}
          >
            {celebration ? (
              <FinishedCard
                title={hit.title}
                celebration={celebration}
                confirmation={undo.offered && moveLine}
                onClose={() => {
                  closeCelebration();
                  title.current?.focus({ preventScroll: true });
                  title.current?.scrollIntoView({ block: 'nearest' });
                }}
              />
            ) : (
              moveLine
            )}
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
  const { search: addressSearch } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchedWords(searchParams.get('q'));
  const [text, setText] = useState(query);
  const [queryBefore, setQueryBefore] = useState(query);
  if (query !== queryBefore) {
    setQueryBefore(query);
    setText(query);
  }
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const searchQuery = useQuery(SearchBooksDocument, {
    variables: { query },
    skip: !query,
    context: NEVER_REREAD,
  });
  const searching = searchQuery.loading;
  const books = searchQuery.data?.searchBooks;
  // `query` still holds the old words for a second press that lands before the redraw.
  const pushedWords = useRef<string | null>(null);
  useEffect(() => {
    pushedWords.current = null;
  }, [query]);
  const shelfQuery = useQuery(SearchShelfDocument, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });
  const reader = shelfQuery.data?.profile;
  // Not loaded while a cached copy is showing: it can miss books shelved since it was cached.
  const shelfLoaded = Boolean(reader) && !shelfQuery.loading && !shelfQuery.error;
  const shelfBySourceId = useMemo(() => {
    const shelves = new Map<string, CachedShelfEntry>();
    for (const entry of reader?.shelf ?? []) {
      if (entry.book.sourceId) shelves.set(entry.book.sourceId, entry);
    }
    return shelves;
  }, [reader]);

  // A failed reload shows through shelfQuery.error, so the rejected promise has nothing more to say.
  const reloadShelf = () => void shelfQuery.refetch().catch(() => undefined);

  function search(event: FormEvent) {
    event.preventDefault();
    const words = text.trim();
    if (!words || words === pushedWords.current) return;
    if (words === query) return void searchQuery.refetch().catch(() => undefined);
    // Not `network-only` on the query, which would also ask again on going back.
    client.cache.evict({ id: 'ROOT_QUERY', fieldName: 'searchBooks', args: { query: words } });
    pushedWords.current = words;
    void setSearchParams({ q: words }, { preventScrollReset: true });
  }

  // The API answers null for another family's id and for a malformed one alike.
  if (shelfQuery.data && !shelfQuery.data.profile) return <NotFound />;

  return (
    <Flex direction="column" gap="5">
      <BackLink to={`/p/${profileId}`}>Back to the shelves</BackLink>
      <PageHeading titleParts={['Find a book', reader?.name]} size={{ initial: '7', sm: '8' }}>
        Find a book
      </PageHeading>
      <form onSubmit={search}>
        <Flex gap="3" align="end" wrap="wrap">
          <div style={{ flex: '1 1 16rem' }}>
            <Field label="Title, author or ISBN">
              <TextField.Root
                size="3"
                value={text}
                maxLength={MAX_SEARCH_CHARACTERS}
                onChange={(event) => setText(event.target.value)}
              >
                <TextField.Slot>
                  <MagnifyingGlassIcon aria-hidden="true" />
                </TextField.Slot>
              </TextField.Root>
            </Field>
          </div>
          <Button type="submit" size="3" disabled={!text.trim() || (searching && text.trim() === query)}>
            Search
          </Button>
        </Flex>
      </form>
      {shelfQuery.error && (
        <Flex direction="column" gap="2" align="start">
          <Alert>Couldn’t load this reader’s shelf, so books can’t be added until it loads.</Alert>
          <Button type="button" variant="soft" highContrast onClick={reloadShelf}>
            Try again
          </Button>
        </Flex>
      )}
      {searching && <Loading>Searching…</Loading>}
      {searchQuery.error && !searching && <Alert>{describeError(searchQuery.error)}</Alert>}
      {books &&
        !searching &&
        (books.length === 0 ? (
          <Text color="gray">No books found for “{query}”.</Text>
        ) : (
          <ul key={query} className="card-list">
            {books.map((hit) => (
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
        Can’t find it?{' '}
        <TextLink to={{ pathname: `/p/${profileId}/add`, search: addressSearch }}>Add it yourself</TextLink>
      </Text>
    </Flex>
  );
}
