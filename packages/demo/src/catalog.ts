import type { BookSearchResult, BookSource } from '@gnl-books/core';

type CatalogBook = BookSearchResult & { isbn13: string; pages: number; releaseYear: number };

// Every title, author and ISBN is made up. There are no covers, so nothing is fetched from outside.
export const CATALOG: CatalogBook[] = [
  {
    sourceId: '1001',
    title: 'The Lantern Marsh',
    authors: ['Odile Farrow'],
    isbn13: '9790000010011',
    pages: 212,
    releaseYear: 2014,
    seriesName: 'Marsh Lights',
    seriesPosition: 1,
    description: 'Two cousins follow a row of lights across the fen.',
  },
  {
    sourceId: '1002',
    title: 'The Heron’s Key',
    authors: ['Odile Farrow'],
    isbn13: '9790000010028',
    pages: 248,
    releaseYear: 2016,
    seriesName: 'Marsh Lights',
    seriesPosition: 2,
  },
  {
    sourceId: '1003',
    title: 'A Pocket Full of Comets',
    authors: ['Bram Ellery'],
    isbn13: '9790000010035',
    pages: 96,
    releaseYear: 2019,
  },
  {
    sourceId: '1004',
    title: 'The Extraordinarily Long and Thoroughly Unhurried Voyage of a Teacup Across Seven Quiet Seas',
    authors: ['Wilhelmina Sturt', 'Rafe Oduya'],
    isbn13: '9790000010042',
    pages: 388,
    releaseYear: 2008,
  },
  {
    sourceId: '1005',
    title: 'Salt and Signal',
    authors: ['Ines Calloway'],
    isbn13: '9790000010059',
    pages: 340,
    releaseYear: 2021,
  },
  {
    sourceId: '1006',
    title: 'The Orchard Ledger',
    authors: ['Ines Calloway'],
    isbn13: '9790000010066',
    pages: 415,
    releaseYear: 2023,
  },
  {
    sourceId: '1007',
    title: 'Badger Builds a Boat',
    authors: ['Poppy Lindqvist'],
    isbn13: '9790000010073',
    pages: 32,
    releaseYear: 2020,
  },
  {
    sourceId: '1008',
    title: 'Night Shift at the Observatory',
    authors: ['Tomas Wren'],
    isbn13: '9790000010080',
    pages: 276,
    releaseYear: 2018,
  },
  {
    sourceId: '1009',
    title: 'How Rivers Remember',
    authors: ['Margit Sole'],
    isbn13: '9790000010097',
    pages: 304,
    releaseYear: 2012,
  },
  {
    sourceId: '1010',
    title: 'The Clockmaker’s Goat',
    authors: ['Bram Ellery'],
    isbn13: '9790000010103',
    pages: 154,
    releaseYear: 2022,
  },
  {
    sourceId: '1011',
    title: 'Winter at Gull Point',
    authors: ['Tomas Wren'],
    isbn13: '9790000010110',
    pages: 298,
    releaseYear: 2024,
  },
  {
    sourceId: '1012',
    title: 'The Glass Cartographer',
    authors: ['Wilhelmina Sturt'],
    isbn13: '9790000010127',
    pages: 462,
    releaseYear: 2015,
  },
];

function matches(book: CatalogBook, query: string): boolean {
  const isbn = query.replace(/[-\s]/g, '');
  if (/^\d{13}$/.test(isbn)) return book.isbn13 === isbn;
  return [book.title, ...book.authors].some((field) => field.toLowerCase().includes(query));
}

export const demoCatalog: BookSource = {
  name: 'hardcover',
  async search(query, { limit = 20 } = {}) {
    // Typed apostrophes are straight; the titles' are curly.
    const text = query.trim().toLowerCase().replaceAll("'", '’');
    return text ? CATALOG.filter((book) => matches(book, text)).slice(0, limit) : [];
  },
  async getById(sourceId) {
    return CATALOG.find((book) => book.sourceId === sourceId) ?? null;
  },
};
