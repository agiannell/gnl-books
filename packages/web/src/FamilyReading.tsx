import { useApolloClient, useQuery } from '@apollo/client/react';
import { Card, Flex, Heading, Text } from '@radix-ui/themes';
import { useId, useState } from 'react';
import Cover from './Cover.tsx';
import { type CurrentRead, othersReads } from './currentReads.ts';
import { AddToShelfDocument, CurrentReadsDocument, ProfilePageDocument } from './queries.generated.ts';
import { idOfShelvedBook } from './shelvedBook.ts';
import { SHELF_NAMES, type ShelfName } from './shelfMoves.ts';
import type { ShelfItem } from './shelfView.ts';
import { Alert, FocusKeepingButton } from './ui.tsx';
import { useEdit } from './useEdit.ts';
import { useHeldPosition } from './useHeldPosition.ts';
import { usePinnedTop } from './usePinnedTop.ts';

const nameList = new Intl.ListFormat('en-US');

interface SharedBookProps {
  book: CurrentRead['book'];
  readerNames: string[];
  profileId: string;
  shelf: ShelfName | undefined;
  sectionAdding: boolean;
  onAddingChange: (adding: boolean) => void;
}

function SharedBook({ book, readerNames, profileId, shelf, sectionAdding, onAddingChange }: SharedBookProps) {
  const client = useApolloClient();
  const { run, busy, error } = useEdit();
  const { row, hold, release } = useHeldPosition<HTMLDivElement>(shelf !== undefined);
  const { pinned: foot, pin: pinFoot } = usePinnedTop<HTMLDivElement>();
  const titleId = useId();

  async function fetchShelfEntry() {
    const result = await client.query({
      query: ProfilePageDocument,
      variables: { id: profileId },
      fetchPolicy: 'network-only',
      // A read already in flight may have been answered before the add.
      context: { queryDeduplication: false },
    });
    return result.data?.profile?.shelf.find((item) => item.book.id === book.id);
  }

  async function addToWantToRead() {
    // Two at once would each scroll back for the same growth of the shelf.
    onAddingChange(true);
    hold();
    // A refusal's words then grow the tile downward, under the button.
    pinFoot();
    const added = await run(async () => {
      // Adding a shelved book would move it, and this page may be older than the shelf.
      if (await fetchShelfEntry()) return;
      const bookId = idOfShelvedBook(book);
      await client.mutate({
        mutation: AddToShelfDocument,
        variables: { profileId, bookId, shelf: 'TO_READ', seenRead: null },
      });
      await fetchShelfEntry();
    });
    if (!added) release();
    onAddingChange(false);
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
              <Flex ref={foot} direction="column" gap="1" align="start" pt="2" className="tile-foot">
                <div className="shared-action">
                  {shelf ? (
                    <Text as="div" size="2" weight="medium">
                      On your {SHELF_NAMES[shelf]} shelf
                    </Text>
                  ) : (
                    <FocusKeepingButton
                      type="button"
                      size="3"
                      variant="soft"
                      highContrast
                      aria-describedby={titleId}
                      unavailable={sectionAdding}
                      onClick={() => void addToWantToRead()}
                    >
                      {busy ? 'Adding…' : SHELF_NAMES.TO_READ}
                    </FocusKeepingButton>
                  )}
                </div>
                {error && <Alert>{error}</Alert>}
              </Flex>
            </Flex>
          </div>
        </div>
      </Card>
    </li>
  );
}

export default function FamilyReading({ profileId, shelf }: { profileId: string; shelf: ShelfItem[] }) {
  const { data } = useQuery(CurrentReadsDocument, { fetchPolicy: 'cache-and-network' });
  const [adding, setAdding] = useState(false);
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
            sectionAdding={adding}
            onAddingChange={setAdding}
          />
        ))}
      </ul>
    </section>
  );
}
