import { useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import BookFields from './BookFields.tsx';
import { bookFieldValues, type EditableBook, type FieldProblem, typedBook } from './bookFields.ts';
import BookNotFound from './BookNotFound.tsx';
import { focusClicked } from './focus.ts';
import NotFound from './NotFound.tsx';
import PageHeading from './PageHeading.tsx';
import { EditBookPageDocument, EditManualBookDocument } from './queries.generated.ts';
import { idOfShelvedBook } from './shelvedBook.ts';
import { Alert, ErrorAlert, Loading, TextLink } from './ui.tsx';
import { useEdit } from './useEdit.ts';

function EditForm({ book, bookPath, readerName }: { book: EditableBook; bookPath: string; readerName: string }) {
  const [fields, setFields] = useState(() => bookFieldValues(book));
  const [invalid, setInvalid] = useState<FieldProblem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { edit, busy } = useEdit();
  const navigate = useNavigate();
  const cameFromBookPage = Boolean(useLocation().state?.fromBookPage);
  const onThisPage = useRef(true);

  useEffect(() => {
    onThisPage.current = true;
    return () => {
      onThisPage.current = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const typed = typedBook(fields);
    if ('problem' in typed) {
      setInvalid(typed.problem);
      return setError(typed.problem.message);
    }
    const change = {
      mutation: EditManualBookDocument,
      variables: { bookId: idOfShelvedBook(book), input: typed.book },
    };
    if (!(await edit(change, setError)) || !onThisPage.current) return;
    // Going back, so that one more Back does not show the book a second time.
    if (cameFromBookPage) void navigate(-1);
    else void navigate(bookPath, { replace: true });
  }

  return (
    <Flex direction="column" gap="5">
      <PageHeading titleParts={['Edit book', book.title, readerName]} size={{ initial: '7', sm: '8' }}>
        Edit this book
      </PageHeading>
      <Card size="3">
        <form onSubmit={(event) => void submit(event)}>
          <Flex direction="column" gap="4">
            <BookFields values={fields} onChange={setFields} problem={invalid} />
            <Flex>
              {/* Not `disabled`, which would drop the focus of whoever just pressed it. */}
              <Button
                type="submit"
                size="3"
                aria-disabled={busy}
                data-disabled={busy || undefined}
                onClick={focusClicked}
              >
                Save changes
              </Button>
            </Flex>
            {busy && <Loading>Saving…</Loading>}
            {error && <Alert>{error}</Alert>}
          </Flex>
        </form>
      </Card>
      <Text>
        <TextLink to={bookPath}>Back to the book</TextLink>
      </Text>
    </Flex>
  );
}

function EditBook({ profileId, bookId }: { profileId: string; bookId: string }) {
  // Not from the cache: old details in the boxes would be saved back over newer ones.
  const { data, error, refetch } = useQuery(EditBookPageDocument, {
    variables: { id: profileId, bookId },
    fetchPolicy: 'network-only',
  });

  if (!data) return error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />;
  if (!data.profile) return <NotFound />;

  const book = data.profile.entry?.book;
  if (!book || book.sourceId !== null) return <BookNotFound profileId={profileId} readerName={data.profile.name} />;
  return <EditForm book={book} bookPath={`/p/${profileId}/book/${bookId}`} readerName={data.profile.name} />;
}

export default function EditBookPage() {
  const { profileId = '', bookId = '' } = useParams();
  // Keyed, so that nothing typed about one book stays for the next.
  return <EditBook key={`${profileId}/${bookId}`} profileId={profileId} bookId={bookId} />;
}
