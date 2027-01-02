import { useApolloClient, useQuery } from '@apollo/client/react';
import { Card, Flex } from '@radix-ui/themes';
import { type FormEvent, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import BackLink from './BackLink.tsx';
import BookFields from './BookFields.tsx';
import { EMPTY_BOOK_FIELDS, type FieldProblem, type TypedBook, typedBook } from './bookFields.ts';
import { type FinishAnswer, type FinishChoice, finishVariables } from './finishAnswer.ts';
import FinishedCard from './FinishedCard.tsx';
import FinishQuestion, { type RefusedDate } from './FinishQuestion.tsx';
import PageHeading from './PageHeading.tsx';
import { dateRefusedAsFuture } from './partialDateEntry.ts';
import { AddManualBookDocument, AddToShelfDocument, FamilyDocument } from './queries.generated.ts';
import { READING_ORDER, SHELF_NAMES, type ShelfName } from './shelfMoves.ts';
import { Alert, Field, FocusKeepingButton, Loading, Status } from './ui.tsx';
import { useCelebration } from './useCelebration.ts';
import { useEdit } from './useEdit.ts';

/** For a book the catalog does not have: type it in and put it on the reader's shelf. */
export default function ManualAddPage() {
  const { profileId = '' } = useParams();
  const client = useApolloClient();
  const { search: addressSearch } = useLocation();
  // Cache only: the header already asks for the family.
  const family = useQuery(FamilyDocument, { fetchPolicy: 'cache-only' });
  const reader = family.data?.family.profiles.find((profile) => profile.id === profileId);
  const [fields, setFields] = useState(EMPTY_BOOK_FIELDS);
  const [invalid, setInvalid] = useState<FieldProblem | null>(null);
  const [shelf, setShelf] = useState<ShelfName>('TO_READ');
  const { run, busy } = useEdit();
  // Not the hook's `error`: a new press has to clear it, even one that saves nothing.
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [firstChoice, setFirstChoice] = useState<FinishChoice>('just-now');
  const [refused, setRefused] = useState<RefusedDate>();
  const card = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const { celebration, celebrate, closeCelebration } = useCelebration(profileId);
  // The form is emptied once the book is saved, and the card still has to name it.
  const [finishedTitle, setFinishedTitle] = useState('');
  // The book is saved before it is shelved. If shelving fails, trying again with the same
  // details must reuse that book: manual books are not matched up, so a second save would be a duplicate.
  const saved = useRef<{ key: string; bookId: string } | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setAdded(null);
    setError(null);
    closeCelebration();
    const typed = typedBook(fields);
    if ('problem' in typed) {
      setAsking(false);
      return setInvalid(typed.problem);
    }
    setRefused(undefined);
    if (shelf === 'READ') setAsking(true);
    else void add(typed.book);
  }

  function finish(answer: FinishAnswer) {
    setFirstChoice(answer.choice);
    setAsking(false);
    // The question is about to go; keep focus on this form.
    card.current?.focus();
    const typed = typedBook(fields);
    if ('problem' in typed) return setInvalid(typed.problem);
    void add(typed.book, finishVariables(answer));
  }

  function cancel() {
    addButton.current?.focus();
    setAsking(false);
  }

  async function add(input: TypedBook, finishedOn: ReturnType<typeof finishVariables> = {}) {
    const key = JSON.stringify(input);
    setError(null);
    await run(
      async () => {
        let bookId = saved.current?.key === key ? saved.current.bookId : undefined;
        if (!bookId) {
          const result = await client.mutate({
            mutation: AddManualBookDocument,
            variables: { input },
          });
          bookId = result.data?.addManualBook.id ?? undefined;
          if (!bookId) throw new Error('The book could not be saved');
          saved.current = { key, bookId };
        }
        const variables = { profileId, bookId, shelf, ...finishedOn, seenRead: null };
        const celebrating = await celebrate({ shelf, dateUnknown: finishedOn.dateUnknown }, async () => {
          const result = await client.mutate({ mutation: AddToShelfDocument, variables });
          return result.data!.addToShelf;
        });
        if (celebrating) setFinishedTitle(input.title);
        else setAdded(`Added “${input.title}” to ${SHELF_NAMES[shelf]}`);
        saved.current = null;
        setFields(EMPTY_BOOK_FIELDS);
      },
      (message) => {
        if (finishedOn.dateRead && dateRefusedAsFuture(message)) {
          const takeFocus = document.activeElement === card.current || document.activeElement === document.body;
          setRefused({ dateRead: finishedOn.dateRead, message, takeFocus });
          setAsking(true);
        } else {
          setError(message);
        }
      },
    );
  }

  return (
    <Flex direction="column" gap="5">
      <BackLink to={{ pathname: `/p/${profileId}/search`, search: addressSearch }}>Back to search</BackLink>
      <BackLink to={`/p/${profileId}`}>Back to the shelves</BackLink>
      <PageHeading titleParts={['Add a book', reader?.name]} size={{ initial: '7', sm: '8' }}>
        Add a book yourself
      </PageHeading>
      <Card size="3" ref={card} tabIndex={-1}>
        <Flex direction="column" gap="4">
          {/* The question has its own form, so it sits outside this one. */}
          <form onSubmit={submit}>
            <Flex direction="column" gap="4">
              <BookFields
                values={fields}
                onChange={setFields}
                problem={invalid}
                onProblemRetyped={() => setInvalid(null)}
                titleRef={titleInput}
              />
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
                <FocusKeepingButton ref={addButton} type="submit" size="3" unavailable={busy}>
                  Add book
                </FocusKeepingButton>
              </Flex>
            </Flex>
          </form>
          {asking && <FinishQuestion firstChoice={firstChoice} refused={refused} onAnswer={finish} onCancel={cancel} />}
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
    </Flex>
  );
}
