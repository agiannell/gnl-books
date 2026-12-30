import { describe, expect, it } from 'vitest';
import type { ShelfItem } from '../src/queries.ts';
import { groupByYear, matchingBooks, sortBooks, type SortOrder } from '../src/shelfView.ts';
import { shelfItem } from './shelfItem.ts';

const titles = (items: ShelfItem[]) => items.map((item) => item.book.title);

const titled = (title: string, over: Parameters<typeof shelfItem>[0] = {}) =>
  shelfItem({ shelf: 'READ', ...over, book: { ...over.book, title } });

describe('matchingBooks', () => {
  const books = [
    titled('Pokémon Adventures', { book: { authors: ['Hidenori Kusaka'] } }),
    titled('The Snowman', { book: { authors: ['Jo Nesbø'] } }),
    titled('Big Brother', { book: { authors: ['Ann Lee', 'Dav Pilkey'], seriesName: 'Dog Man' } }),
  ];
  const found = (search: string) => titles(matchingBooks(books, search));

  it.each([
    ['part of a title', 'ventur', ['Pokémon Adventures']],
    ['any author', 'pilkey', ['Big Brother']],
    ['the series', 'dog man', ['Big Brother']],
    ['another case', 'SNOWMAN', ['The Snowman']],
    ['a title typed without its accent', 'pokemon', ['Pokémon Adventures']],
    ['an accent the title lacks', 'snówman', ['The Snowman']],
    ['a letter that has no separate accent', 'nesbo', ['The Snowman']],
    ['spaces around it', '  snow  ', ['The Snowman']],
  ])('finds by %s', (_what, search, expected) => {
    expect(found(search)).toEqual(expected);
  });

  it('matches a curly apostrophe with a straight one', () => {
    expect(titles(matchingBooks([titled('Charlotte’s Web')], "charlotte's"))).toEqual(['Charlotte’s Web']);
  });

  it.each(['', '   '])('keeps every book for %j', (search) => {
    expect(found(search)).toHaveLength(3);
  });

  it('finds nothing for text that is nowhere', () => {
    expect(found('zebra')).toEqual([]);
  });
});

describe('sortBooks', () => {
  const sorted = (items: ShelfItem[], order: SortOrder) => titles(sortBooks(items, order));

  it('sorts titles without a leading article, ignoring case and accents', () => {
    const books = ['The Zoo', 'A Bear', 'an apple', 'Éclair', 'Theatre', 'Anne', 'Book 10', 'Book 2'].map((title) =>
      titled(title),
    );
    expect(sorted(books, 'title')).toEqual([
      'Anne',
      'an apple',
      'A Bear',
      'Book 2',
      'Book 10',
      'Éclair',
      'Theatre',
      'The Zoo',
    ]);
  });

  it('sorts by the date a book was finished, newest first, with undated books last', () => {
    const books = [
      titled('Old', { dateRead: '2024-05-01', dateAdded: '2026-01-01' }),
      titled('Undated', { dateRead: null }),
      titled('New', { dateRead: '2026-05-01', dateAdded: '2020-01-01' }),
    ];
    expect(sorted(books, 'date')).toEqual(['New', 'Old', 'Undated']);
  });

  it('sorts a waiting book by the date it was added', () => {
    const books = [
      titled('Earlier', { shelf: 'TO_READ', dateAdded: '2025-01-01', dateRead: '2026-06-01' }),
      titled('Later', { shelf: 'TO_READ', dateAdded: '2026-01-01' }),
    ];
    expect(sorted(books, 'date')).toEqual(['Later', 'Earlier']);
  });

  it('sorts by rating, best first, with unrated books last', () => {
    const books = [titled('Unrated'), titled('Three', { rating: 3 }), titled('Five', { rating: 5 })];
    expect(sorted(books, 'rating')).toEqual(['Five', 'Three', 'Unrated']);
  });

  it('ignores the hidden rating of a book that is waiting to be read', () => {
    const books = [titled('B', { shelf: 'TO_READ', rating: 5 }), titled('A', { shelf: 'TO_READ' })];
    expect(sorted(books, 'rating')).toEqual(['A', 'B']);
  });

  it('sorts by the first author’s surname, past a suffix, with authorless books last', () => {
    const by = (title: string, ...authors: string[]) => titled(title, { book: { authors } });
    const books = [
      by('Nobody'),
      by('Young', 'Bo Young', 'Al Abbot'),
      by('King', 'Martin Luther King Jr.'),
      by('Adams', 'Zed Adams'),
    ];
    expect(sorted(books, 'author')).toEqual(['Adams', 'King', 'Young', 'Nobody']);
  });

  it.each<[SortOrder]>([['date'], ['author'], ['rating']])('puts books with an equal %s in title order', (order) => {
    const same = { dateRead: '2026-01-01', rating: 4, book: { authors: ['Ann Lee'] } };
    expect(sorted([titled('The Yak', same), titled('Ant', same)], order)).toEqual(['Ant', 'The Yak']);
  });

  it('puts books that lack the value in title order', () => {
    expect(sorted([titled('Yak'), titled('Ant')], 'rating')).toEqual(['Ant', 'Yak']);
  });

  it('leaves the list it was given as it was', () => {
    const books = [titled('B'), titled('A')];
    sortBooks(books, 'title');
    expect(titles(books)).toEqual(['B', 'A']);
  });
});

describe('partial finish dates', () => {
  const books = ['1998', '1998-06-14', '1997-12-31', '1998-01', '1999', '1998-06', '1998-01-01'].map((dateRead) =>
    titled(dateRead, { dateRead }),
  );

  it('sorts latest first, the exact before the less exact', () => {
    expect(titles(sortBooks(books, 'date'))).toEqual([
      '1999',
      '1998-06-14',
      '1998-06',
      '1998-01-01',
      '1998-01',
      '1998',
      '1997-12-31',
    ]);
  });

  it('puts each in the group of its year', () => {
    expect(groupByYear(books).map((group) => [group.year, group.count])).toEqual([
      ['1999', 1],
      ['1998', 5],
      ['1997', 1],
    ]);
  });
});

describe('groupByYear', () => {
  it('puts the newest year first and undated books last, each with its number of books', () => {
    const books = [
      titled('Undated', { dateRead: null }),
      titled('New Year', { dateRead: '2026-01-01' }),
      titled('New Year’s Eve', { dateRead: '2025-12-31' }),
      titled('Summer', { dateRead: '2026-07-01' }),
    ];
    expect(groupByYear(books).map((group) => [group.year, group.count, titles(group.books)])).toEqual([
      ['2026', 2, ['Summer', 'New Year']],
      ['2025', 1, ['New Year’s Eve']],
      [null, 1, ['Undated']],
    ]);
  });

  it('has no groups for no books', () => {
    expect(groupByYear([])).toEqual([]);
  });
});
