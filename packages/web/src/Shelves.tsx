import { MAX_RATING } from '@gnl-books/limits';
import { Card, Flex, Heading, Text } from '@radix-ui/themes';
import { memo, useDeferredValue, useMemo } from 'react';
import { Link } from 'react-router';
import Cover from './Cover.tsx';
import { formatDate, seriesLabel, stars, timesRead } from './format.ts';
import PageProgress from './PageProgress.tsx';
import { useShelfChoices } from './shelfChoices.ts';
import { SearchBox, SearchResult, SortChoice } from './ShelfControls.tsx';
import { SHELF_NAMES, type ShelfName } from './shelfMoves.ts';
import { groupByYear, matchingBooks, type ShelfItem, sortBooks, type YearGroup } from './shelfView.ts';
import { useHeldControl } from './useHeldControl.ts';

// In the order a reader cares about: what they are in the middle of first.
const SECTIONS: { shelf: ShelfName; empty: string }[] = [
  { shelf: 'CURRENTLY_READING', empty: 'Nothing being read right now.' },
  { shelf: 'TO_READ', empty: 'No books waiting.' },
  { shelf: 'READ', empty: 'No finished books yet.' },
];

// A shorter library is quicker to look through than to search.
const MOST_BOOKS_WITHOUT_SEARCH = 10;

// Memoized so that a keystroke does not redraw a thousand books.
const Entry = memo(function Entry({ item, profileId }: { item: ShelfItem; profileId: string }) {
  const { book } = item;
  const seriesText = seriesLabel(book);
  return (
    <li>
      <Card size="2">
        <div className="book-row">
          <Cover url={book.coverUrl} />
          <div className="book-body">
            <Flex direction="column" gap="1">
              {/* The link's own area is stretched over the whole card (see index.css), so the card is the tap target. */}
              <Link to={`/p/${profileId}/book/${book.id}`} className="book-title">
                <span className="clamped-title">{book.title}</span>
              </Link>
              <Text as="div" size="2" color="gray">
                by {book.authors.join(', ')}
              </Text>
              {seriesText && (
                <Text as="div" size="2" color="gray">
                  {seriesText}
                </Text>
              )}
              {item.shelf === 'CURRENTLY_READING' && item.readCount > 0 && (
                <Text as="div" size="2">
                  Reading again
                </Text>
              )}
              {item.shelf === 'CURRENTLY_READING' && (
                <PageProgress
                  page={item.currentPage}
                  percent={item.currentPercent}
                  pageCount={book.pages}
                  as="div"
                  size="2"
                />
              )}
              {item.shelf === 'READ' && (
                <Flex direction="column" gap="1" className="tile-foot">
                  {item.rating !== null && (
                    <div role="img" aria-label={`${item.rating} out of ${MAX_RATING} stars`} className="stars">
                      {stars(item.rating)}
                    </div>
                  )}
                  <Text as="div" size="2" color="gray">
                    {item.readCount > 1
                      ? timesRead(item.readCount)
                      : item.dateRead
                        ? `Finished ${formatDate(item.dateRead)}`
                        : SHELF_NAMES.READ}
                  </Text>
                </Flex>
              )}
            </Flex>
          </div>
        </div>
      </Card>
    </li>
  );
});

function BookList({ books, profileId }: { books: ShelfItem[]; profileId: string }) {
  return (
    <ul className="card-grid">
      {books.map((item) => (
        <Entry key={item.id} item={item} profileId={profileId} />
      ))}
    </ul>
  );
}

interface YearProps {
  group: YearGroup;
  open: boolean;
  locked: boolean;
  onToggle: (summary: HTMLElement) => void;
  profileId: string;
}

function Year({ group, open, locked, onToggle, profileId }: YearProps) {
  return (
    <details className="year" open={open}>
      <summary
        aria-disabled={locked || undefined}
        tabIndex={locked ? -1 : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (!locked) onToggle(event.currentTarget);
        }}
      >
        {group.year ?? 'Date not known'} ({group.count})
      </summary>
      {open && <BookList books={group.books} profileId={profileId} />}
    </details>
  );
}

interface ShelvesProps {
  items: ShelfItem[];
  profileId: string;
  readerName: string;
}

/** A reader's books in three lists, each book with its cover. */
export default function Shelves({ items, profileId, readerName }: ShelvesProps) {
  const [choices, choose] = useShelfChoices(profileId);
  const searchable = items.length > MOST_BOOKS_WITHOUT_SEARCH;
  const sortable = (['TO_READ', 'READ'] as const).some(
    (shelf) => items.filter((item) => item.shelf === shelf).length > 1,
  );
  const order = sortable ? choices.order : 'date';
  const search = useDeferredValue(searchable ? choices.search : '');
  const searching = search.trim() !== '';

  const ordered = useMemo(
    () =>
      SECTIONS.map((section) => {
        const books = items.filter((item) => item.shelf === section.shelf);
        return { ...section, books: section.shelf === 'CURRENTLY_READING' ? books : sortBooks(books, order) };
      }),
    [items, order],
  );
  const sections = ordered.map((section) => ({ ...section, books: matchingBooks(section.books, search) }));
  const found = sections.reduce((total, section) => total + section.books.length, 0);
  let result = '';
  if (searching) {
    result =
      found === 0 ? `Nothing on ${readerName}’s shelves matches` : `${found} ${found === 1 ? 'book' : 'books'} found`;
  }

  const { container, hold } = useHeldControl<HTMLDivElement>(search !== (searchable ? choices.search : ''));
  function chooseFrom(control: Element, change: Parameters<typeof choose>[0]) {
    hold(control);
    choose(change);
  }

  return (
    <Flex ref={container} direction="column" gap="6">
      {(searchable || sortable) && (
        <div>
          <div className="find-row">
            {searchable && (
              <SearchBox search={choices.search} onSearch={(text, box) => chooseFrom(box, { search: text })} />
            )}
            {sortable && (
              <SortChoice order={choices.order} onSort={(next, select) => chooseFrom(select, { order: next })} />
            )}
          </div>
          {searchable && <SearchResult search={search} message={result} />}
        </div>
      )}

      {sections.map(({ shelf, empty, books }) => {
        if (searching && books.length === 0) return null;
        return (
          <section key={shelf} aria-labelledby={`shelf-${shelf}`}>
            <Heading as="h2" size="5" mb="3" id={`shelf-${shelf}`}>
              {SHELF_NAMES[shelf]} ({books.length})
            </Heading>
            {books.length === 0 ? (
              <Text as="p" color="gray">
                {empty}
              </Text>
            ) : shelf === 'READ' && order === 'date' ? (
              <Flex direction="column" gap="3">
                {groupByYear(books).map((group, index) => {
                  const year = group.year ?? 'unknown';
                  const open = searching || (choices.openYears[year] ?? index === 0);
                  return (
                    <Year
                      key={year}
                      group={group}
                      open={open}
                      locked={searching}
                      onToggle={(summary) =>
                        chooseFrom(summary, { openYears: { ...choices.openYears, [year]: !open } })
                      }
                      profileId={profileId}
                    />
                  );
                })}
              </Flex>
            ) : (
              <BookList books={books} profileId={profileId} />
            )}
          </section>
        );
      })}
    </Flex>
  );
}
