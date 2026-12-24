import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Heading, Text } from '@radix-ui/themes';
import { useId } from 'react';
import Cover from './Cover.tsx';
import { othersReads } from './currentReads.ts';
import {
  ADD_TO_SHELF,
  CURRENT_READS,
  type CurrentRead,
  type CurrentReadsData,
  PROFILE,
  type ProfileData,
  type ShelfItem,
  type ShelfName,
} from './queries.ts';
import { SHELF_NAMES } from './shelfMoves.ts';
import { Alert } from './ui.tsx';
import { useEdit } from './useEdit.ts';
import { useHeldPosition } from './useHeldPosition.ts';

const nameList = new Intl.ListFormat('en-US');

interface SharedBookProps {
  book: CurrentRead['book'];
  readerNames: string[];
  profileId: string;
  shelf: ShelfName | undefined;
}

function SharedBook({ book, readerNames, profileId, shelf }: SharedBookProps) {
  const client = useApolloClient();
  const { run, busy, error } = useEdit();
  const { row, hold, release } = useHeldPosition<HTMLDivElement>(shelf !== undefined);
  const titleId = useId();

  // Not a refetch, which would swap the page for its spinner: this only updates the cache.
  async function fetchShelfEntry() {
    const result = await client.query<ProfileData>({
      query: PROFILE,
      variables: { id: profileId },
      fetchPolicy: 'network-only',
    });
    return result.data?.profile?.shelf.find((item) => item.book.id === book.id);
  }

  async function addToWantToRead() {
    if (busy) return;
    hold();
    const added = await run(async () => {
      // Adding a shelved book would move it, and this page may be older than the shelf.
      if (await fetchShelfEntry()) return;
      await client.mutate({ mutation: ADD_TO_SHELF, variables: { profileId, bookId: book.id, shelf: 'TO_READ' } });
      await fetchShelfEntry();
    });
    if (!added) release();
  }

  return (
    <li>
      <Card size="2" ref={row} tabIndex={-1} className="below-header">
        <div className="book-row">
          <Cover url={book.coverUrl} />
          <div className="book-body">
            <Flex direction="column" gap="1" align="start">
              <Text as="div" size="4" weight="bold" id={titleId} className="shared-title">
                {book.title}
              </Text>
              {book.authors.length > 0 && (
                <Text as="div" size="2" color="gray">
                  by {book.authors.join(', ')}
                </Text>
              )}
              <Text as="div" size="2" className="shared-title">
                {nameList.format(readerNames)} {readerNames.length === 1 ? 'is' : 'are'} reading this
              </Text>
              <div className="shared-action">
                {shelf ? (
                  <Text as="div" size="2" weight="medium">
                    On your {SHELF_NAMES[shelf]} shelf
                  </Text>
                ) : (
                  <Button
                    type="button"
                    size="3"
                    variant="soft"
                    highContrast
                    aria-describedby={titleId}
                    // Not `disabled`, which would drop the focus.
                    aria-disabled={busy || undefined}
                    data-disabled={busy || undefined}
                    onClick={() => void addToWantToRead()}
                  >
                    {busy ? 'Adding…' : 'Want to read'}
                  </Button>
                )}
              </div>
              {error && <Alert>{error}</Alert>}
            </Flex>
          </div>
        </div>
      </Card>
    </li>
  );
}

export default function FamilyReading({ profileId, shelf }: { profileId: string; shelf: ShelfItem[] }) {
  // A failure leaves the section out: the reader's own page does not depend on it.
  const { data } = useQuery<CurrentReadsData>(CURRENT_READS, { fetchPolicy: 'cache-and-network' });
  const books = data ? othersReads(data.family.currentReads, data.family.profiles, profileId) : [];
  if (books.length === 0) return null;

  return (
    <section aria-labelledby="family-reading">
      <Heading as="h2" size="5" mb="3" id="family-reading">
        Your family is reading
      </Heading>
      <ul className="card-grid">
        {books.map(({ book, readerNames }) => (
          <SharedBook
            key={book.id}
            book={book}
            readerNames={readerNames}
            profileId={profileId}
            shelf={shelf.find((item) => item.book.id === book.id)?.shelf}
          />
        ))}
      </ul>
    </section>
  );
}
