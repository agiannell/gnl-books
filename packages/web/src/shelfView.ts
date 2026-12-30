import type { ProfilePageQuery } from './queries.generated.ts';

/** One book on a reader's shelf. Start and finish dates are `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; `coverUrl` is https on Hardcover's host. */
export type ShelfItem = NonNullable<ProfilePageQuery['profile']>['shelf'][number];

export type SortOrder = 'date' | 'title' | 'author' | 'rating';

export interface YearGroup {
  /** Null for books with no finish date. */
  year: string | null;
  count: number;
  books: ShelfItem[];
}

const collator = new Intl.Collator('en-US', { sensitivity: 'base', numeric: true });

// Letters such as ø have no accent to strip, and phones type ’ for '.
const PLAIN_LETTERS: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', '’': "'", '‘': "'" };

export const foldText = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[øłđ’‘]/g, (letter) => PLAIN_LETTERS[letter]!);

export function matchingBooks(items: ShelfItem[], search: string): ShelfItem[] {
  const wanted = foldText(search.trim());
  if (wanted === '') return items;
  return items.filter(({ book }) =>
    [book.title, book.seriesName ?? '', ...book.authors].some((text) => foldText(text).includes(wanted)),
  );
}

const titleKey = (item: ShelfItem) => item.book.title.replace(/^(the|an|a)\s+/i, '');

function authorKey(item: ShelfItem): string | null {
  const words = item.book.authors[0]?.trim().split(/\s+/) ?? [];
  while (words.length > 1 && /^(jr|sr|ii|iii|iv)\.?$/i.test(words.at(-1)!)) words.pop();
  const surname = words.pop()?.replace(/,$/, '');
  return surname ? [surname, ...words].join(' ') : null;
}

const finishedOrAdded = (item: ShelfItem) => (item.shelf === 'READ' ? item.dateRead : item.dateAdded);

// A book moved back from Read keeps its rating, which its card no longer shows.
const shownRating = (item: ShelfItem) => (item.shelf === 'READ' ? item.rating : null);

type Comparison = (a: ShelfItem, b: ShelfItem) => number;

function missingLast<Value>(
  valueOf: (item: ShelfItem) => Value | null,
  compare: (a: Value, b: Value) => number,
): Comparison {
  return (a, b) => {
    const [left, right] = [valueOf(a), valueOf(b)];
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    return compare(left, right);
  };
}

const byTitle: Comparison = (a, b) => collator.compare(titleKey(a), titleKey(b));

const COMPARISONS: Record<SortOrder, Comparison> = {
  date: missingLast(finishedOrAdded, (a, b) => b.localeCompare(a)),
  title: byTitle,
  author: missingLast(authorKey, collator.compare),
  rating: missingLast(shownRating, (a, b) => b - a),
};

export const sortBooks = (items: ShelfItem[], order: SortOrder): ShelfItem[] =>
  [...items].sort((a, b) => COMPARISONS[order](a, b) || byTitle(a, b));

export function groupByYear(items: ShelfItem[]): YearGroup[] {
  const years = new Map<string | null, ShelfItem[]>();
  for (const item of sortBooks(items, 'date')) {
    const year = item.dateRead?.slice(0, 4) ?? null;
    const books = years.get(year);
    if (books) books.push(item);
    else years.set(year, [item]);
  }
  return [...years].map(([year, books]) => ({ year, count: books.length, books }));
}
