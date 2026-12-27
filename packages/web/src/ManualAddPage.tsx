import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Grid, Text, TextField } from '@radix-ui/themes';
import { type FormEvent, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion from './FinishQuestion.tsx';
import PageHeading from './PageHeading.tsx';
import { ADD_MANUAL_BOOK, ADD_TO_SHELF, FAMILY, type FamilyData, type ShelfName } from './queries.ts';
import { describeError } from './errors.ts';
import { READING_ORDER, SHELF_NAMES } from './shelfMoves.ts';
import { Alert, Field, Loading, Status, TextLink } from './ui.tsx';
import { type SavedEntry, useCelebration } from './useCelebration.ts';

/** A whole number from a text box, null when it is empty, or undefined when it is not a number. */
function wholeNumber(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

/** For a book the catalog does not have: type it in and put it on the reader's shelf. */
export default function ManualAddPage() {
  const { profileId = '' } = useParams();
  const client = useApolloClient();
  const { search: addressSearch } = useLocation();
  // Cache only: the header already asks for the family.
  const family = useQuery<FamilyData>(FAMILY, { fetchPolicy: 'cache-only' });
  const reader = family.data?.family.profiles.find((profile) => profile.id === profileId);
  const [title, setTitle] = useState('');
  const [authors, setAuthors] = useState('');
  const [pages, setPages] = useState('');
  const [year, setYear] = useState('');
  const [shelf, setShelf] = useState<ShelfName>('TO_READ');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const card = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId);
  // The form is emptied once the book is saved, and the card still has to name it.
  const [finishedTitle, setFinishedTitle] = useState('');
  // The book is saved before it is shelved. If shelving fails, trying again with the same
  // details must reuse that book: manual books are not matched up, so a second save would be a duplicate.
  const saved = useRef<{ key: string; bookId: string } | null>(null);

  function typedBook() {
    const authorList = authors
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    const pageCount = wholeNumber(pages);
    const releaseYear = wholeNumber(year);
    if (!title.trim()) return 'Give the book a title';
    if (authorList.length === 0) return 'Give at least one author';
    if (pageCount === undefined) return 'Pages must be a whole number';
    if (releaseYear === undefined) return 'Year must be a whole number';
    return { title: title.trim(), authors: authorList, pages: pageCount, releaseYear };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setAdded(null);
    closeCelebration();
    const input = typedBook();
    if (typeof input === 'string') {
      setAsking(false);
      return setError(input);
    }
    setError(null);
    if (shelf === 'READ') setAsking(true);
    else void add(input);
  }

  function finish(answer: FinishAnswer) {
    setFirstChoice(answer.choice);
    setAsking(false);
    // The question is about to go; keep focus on this form.
    card.current?.focus();
    const input = typedBook();
    if (typeof input === 'string') return setError(input);
    void add(input, finishVariables(answer));
  }

  function cancel() {
    addButton.current?.focus();
    setAsking(false);
  }

  async function add(input: Exclude<ReturnType<typeof typedBook>, string>, finishedOn: ReturnType<typeof finishVariables> = {}) {
    const key = JSON.stringify(input);
    setError(null);
    setBusy(true);
    try {
      let bookId = saved.current?.key === key ? saved.current.bookId : undefined;
      if (!bookId) {
        const result = await client.mutate<{ addManualBook: { id: string } }>({
          mutation: ADD_MANUAL_BOOK,
          variables: { input },
        });
        bookId = result.data?.addManualBook.id;
        if (!bookId) throw new Error('The book could not be saved');
        saved.current = { key, bookId };
      }
      const variables = { profileId, bookId, shelf, ...finishedOn, seenRead: null };
      const celebrating = await celebrate({ shelf, dateUnknown: finishedOn.dateUnknown }, async () => {
        const result = await client.mutate<{ addToShelf: SavedEntry }>({ mutation: ADD_TO_SHELF, variables });
        return result.data!.addToShelf;
      });
      if (celebrating) setFinishedTitle(input.title);
      else setAdded(`Added “${input.title}” to ${SHELF_NAMES[shelf]}`);
      saved.current = null;
      setTitle('');
      setAuthors('');
      setPages('');
      setYear('');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Flex direction="column" gap="5">
      <PageHeading titleParts={['Add a book', reader?.name]} size={{ initial: '7', sm: '8' }}>
        Add a book yourself
      </PageHeading>
      <Card size="3" ref={card} tabIndex={-1}>
        <Flex direction="column" gap="4">
          {/* The question has its own form, so it sits outside this one. */}
          <form onSubmit={submit}>
            <Flex direction="column" gap="4">
              <Field label="Title">
                <TextField.Root ref={titleInput} size="3" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Authors, separated by commas">
                <TextField.Root size="3" value={authors} onChange={(e) => setAuthors(e.target.value)} />
              </Field>
              <Grid columns={{ initial: '1', sm: '2' }} gap="4">
                <Field label="Pages (optional)">
                  <TextField.Root size="3" value={pages} inputMode="numeric" onChange={(e) => setPages(e.target.value)} />
                </Field>
                <Field label="Year published (optional)">
                  <TextField.Root size="3" value={year} inputMode="numeric" onChange={(e) => setYear(e.target.value)} />
                </Field>
              </Grid>
              <Field label="Shelf">
                <select
                  className="native"
                  value={shelf}
                  onChange={(e) => {
                    setShelf(e.target.value as ShelfName);
                    setAsking(false);
                  }}
                >
                  {READING_ORDER.map((option) => (
                    <option key={option} value={option}>
                      {SHELF_NAMES[option]}
                    </option>
                  ))}
                </select>
              </Field>
              <Flex>
                <Button ref={addButton} type="submit" size="3" disabled={busy}>
                  Add book
                </Button>
              </Flex>
            </Flex>
          </form>
          {asking && <FinishQuestion firstChoice={firstChoice} onAnswer={finish} onCancel={cancel} />}
          {busy && <Loading>Adding…</Loading>}
          {added && <Status>{added}</Status>}
          {celebration && (
            <FinishedCard
              title={finishedTitle}
              celebration={celebration}
              onClose={() => {
                closeCelebration();
                titleInput.current?.focus();
              }}
            />
          )}
          {error && <Alert>{error}</Alert>}
        </Flex>
      </Card>
      <Text>
        <TextLink to={{ pathname: `/p/${profileId}/search`, search: addressSearch }}>Back to search</TextLink> ·{' '}
        <TextLink to={`/p/${profileId}`}>Back to the shelves</TextLink>
      </Text>
    </Flex>
  );
}
