import type { ShelfItem } from '../src/shelfView.ts';

let made = 0;

export const shelfItem = (
  over: Partial<Omit<ShelfItem, 'book'>> & { book?: Partial<ShelfItem['book']> } = {},
): ShelfItem => {
  made += 1;
  const { book, ...rest } = over;
  return {
    id: `e-${made}`,
    shelf: 'TO_READ',
    rating: null,
    dateAdded: '2026-01-01',
    dateRead: null,
    readCount: 0,
    currentPage: null,
    currentPercent: null,
    book: {
      id: `b-${made}`,
      title: `Book ${made}`,
      authors: ['Ann Lee'],
      pages: null,
      coverUrl: null,
      seriesName: null,
      seriesPosition: null,
      ...book,
    },
    ...rest,
  };
};
