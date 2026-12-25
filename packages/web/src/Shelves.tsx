import { Card, Flex, Heading, Text } from '@radix-ui/themes';
import { memo, useDeferredValue, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import Cover from './Cover.tsx';
import { formatDate, seriesLabel, stars } from './format.ts';
import { keepInPlace } from './keepInPlace.ts';
import type { ShelfItem, ShelfName } from './queries.ts';
import { UNTOUCHED, useShelfChoices } from './shelfChoices.ts';
import { SearchBox, SearchResult, SortChoice } from './ShelfControls.tsx';
import { SHELF_NAMES } from './shelfMoves.ts';
import { groupByYear, matchingBooks, sortBooks, type SortOrder, type YearGroup } from './shelfView.ts';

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
  const reading = item.shelf === 'CURRENTLY_READING' && item.currentPage !== null;
  return (
    <li>
      <Card size="2">
        <div className="book-row">
          <Cover url={book.coverUrl} />
          <div className="book-body">
            <Flex direction="column" gap="1">
              {/* The link's own area is stretched over the whole card (see index.css), so the card is the tap target. */}
              <Link to={`/p/${profileId}/book/${book.id}`} className="book-title">
                {book.title}
              </Link>
              <Text as="div" size="2" color="gray">
                by {book.authors.join(', ')}
              </Text>
              {seriesText && (
                <Text as="div" size="2" color="gray">
                  {seriesText}
                </Text>
              )}
              {reading && (
                <>
                  <Text as="div" size="2">
                    {book.pages ? `Page ${item.currentPage} of ${book.pages}` : `Page ${item.currentPage}`}
                  </Text>
                  {/* The words above say it; the bar is only for the eye. */}
                  {book.pages ? <progress aria-hidden="true" value={Math.min(item.currentPage!, book.pages)} max={book.pages} /> : null}
                </>
              )}
              {item.shelf === 'READ' && item.rating !== null && (
                <div role="img" aria-label={`${item.rating} out of 5 stars`} className="stars">
                  {stars(item.rating)}
                </div>
              )}
              {item.shelf === 'READ' && (
                <Text as="div" size="2" color="gray">
                  {item.dateRead ? `Finished ${formatDate(item.dateRead)}` : SHELF_NAMES.READ}
                </Text>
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
  /** The family's day, `YYYY-MM-DD`. */
  today: string;
}

/** A reader's books in three lists. Key it by the reader. */
export default function Shelves({ items, profileId, readerName, today }: ShelvesProps) {
  const [choices, choose] = useShelfChoices(profileId);
  const searchable = items.length > MOST_BOOKS_WITHOUT_SEARCH;
  const sortable = (['TO_READ', 'READ'] as const).some((shelf) => items.filter((item) => item.shelf === shelf).length > 1);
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
    result = found === 0 ? `Nothing on ${readerName}’s shelves matches` : `${found} ${found === 1 ? 'book' : 'books'} found`;
  }

  const currentYear = today.slice(0, 4);
  const isOpen = (year: string | null) => searching || (choices.openYears[year ?? 'unknown'] ?? year === currentYear);
  const container = useRef<HTMLDivElement>(null);
  // Room kept for a year that was closed would be a gap in the next list.
  function find(change: { search: string } | { order: SortOrder }) {
    container.current!.style.paddingBottom = '';
    choose(change);
  }
  const toggle = (year: string | null, summary: HTMLElement) =>
    keepInPlace(summary, container.current!, () =>
      choose({ openYears: { ...choices.openYears, [year ?? 'unknown']: !isOpen(year) } }),
    );

  return (
    // Once a control is used, a shorter list must not let the page scroll the control away from the pointer.
    <Flex ref={container} direction="column" gap="6" className={choices === UNTOUCHED ? undefined : 'shelves-in-use'}>
      {(searchable || sortable) && (
        <div>
          <div className="find-row">
            {searchable && <SearchBox search={choices.search} onSearch={(text) => find({ search: text })} />}
            {sortable && <SortChoice order={choices.order} onSort={(next) => find({ order: next })} />}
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
                {groupByYear(books).map((group) => (
                  <Year
                    key={group.year ?? 'unknown'}
                    group={group}
                    open={isOpen(group.year)}
                    locked={searching}
                    onToggle={(summary) => toggle(group.year, summary)}
                    profileId={profileId}
                  />
                ))}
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
