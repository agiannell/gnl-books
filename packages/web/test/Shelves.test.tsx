import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { ShelfItem } from '../src/queries.ts';
import ShelvesInRouter from '../src/Shelves.tsx';

// Each title is a link, so the list needs a router around it.
const Shelves = ({ items }: { items: ShelfItem[] }) => (
  <MemoryRouter>
    <ShelvesInRouter items={items} profileId="p-2" />
  </MemoryRouter>
);

let n = 0;
const item = (over: Partial<Omit<ShelfItem, 'book'>> & { book?: Partial<ShelfItem['book']> } = {}): ShelfItem => {
  n += 1;
  const { book, ...rest } = over;
  return {
    id: `e-${n}`,
    shelf: 'TO_READ',
    rating: null,
    dateRead: null,
    currentPage: null,
    book: { id: `b-${n}`, title: `Book ${n}`, authors: ['Ann Lee'], pages: null, coverUrl: null, seriesName: null, seriesPosition: null, ...book },
    ...rest,
  };
};

const section = (title: RegExp) => within(screen.getByRole('region', { name: title }));

describe('Shelves', () => {
  it('shows each book’s cover from Hardcover, and a plain tile for a book without one', () => {
    render(
      <Shelves
        items={[
          item({ book: { title: 'With cover', coverUrl: 'https://assets.hardcover.app/books/1/cover.jpg' } }),
          item({ book: { title: 'No cover', coverUrl: null } }),
          item({ book: { title: 'Insecure cover', coverUrl: 'http://assets.hardcover.app/books/2/cover.jpg' } }),
        ]}
      />,
    );
    const row = (title: string) => screen.getByRole('link', { name: title }).closest('li')!;
    expect(row('With cover').querySelector('img')!.getAttribute('src')).toBe('https://assets.hardcover.app/books/1/cover.jpg');
    expect(row('No cover').querySelector('img')).toBeNull();
    expect(row('No cover').querySelector('.cover-placeholder')).not.toBeNull();
    expect(row('Insecure cover').querySelector('img')).toBeNull();
  });

  it('draws a bar for a book being read whose length is known, for the eye only', () => {
    render(<Shelves items={[item({ shelf: 'CURRENTLY_READING', currentPage: 120, book: { pages: 240 } })]} />);
    const bar = document.querySelector('progress')!;
    expect([bar.value, bar.max]).toEqual([120, 240]);
    // The words say it ("Page 120 of 240"), so a screen reader is not told twice.
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('draws no bar when the length is unknown, and never past full', () => {
    render(
      <Shelves
        items={[
          item({ shelf: 'CURRENTLY_READING', currentPage: 30, book: { pages: null } }),
          item({ shelf: 'CURRENTLY_READING', currentPage: 999, book: { pages: 240 } }),
        ]}
      />,
    );
    const bars = [...document.querySelectorAll('progress')];
    expect(bars).toHaveLength(1);
    expect([bars[0]!.value, bars[0]!.max]).toEqual([240, 240]);
  });

  it('links each title to that book’s page for the reader', () => {
    render(<Shelves items={[item({ book: { id: 'b-77', title: 'Dog Man' } })]} />);
    expect(screen.getByRole('link', { name: 'Dog Man' }).getAttribute('href')).toBe('/p/p-2/book/b-77');
  });

  it('lists the three shelves in reading order, each with a count', () => {
    render(<Shelves items={[]} />);
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      'Reading now (0)',
      'Want to read (0)',
      'Read (0)',
    ]);
  });

  it('puts each book on its own shelf', () => {
    render(
      <Shelves
        items={[
          item({ shelf: 'READ', book: { title: 'Finished One' } }),
          item({ shelf: 'TO_READ', book: { title: 'Waiting One' } }),
          item({ shelf: 'CURRENTLY_READING', book: { title: 'Going One' } }),
          item({ shelf: 'TO_READ', book: { title: 'Waiting Two' } }),
        ]}
      />,
    );
    const titles = (name: RegExp) => section(name).queryAllByRole('listitem').map((li) => li.querySelector('a')?.textContent);
    expect(titles(/Reading now/)).toEqual(['Going One']);
    expect(titles(/Want to read/)).toEqual(['Waiting One', 'Waiting Two']);
    expect(titles(/^Read \(/)).toEqual(['Finished One']);
    expect(screen.getByRole('heading', { name: 'Want to read (2)' })).toBeTruthy();
  });

  it('says what an empty shelf is for, and only for that shelf', () => {
    render(<Shelves items={[item({ shelf: 'READ' })]} />);
    expect(section(/Reading now/).getByText('Nothing being read right now.')).toBeTruthy();
    expect(section(/Want to read/).getByText('No books waiting.')).toBeTruthy();
    expect(section(/^Read \(/).queryByText('No finished books yet.')).toBeNull();
  });

  it('names every author', () => {
    render(<Shelves items={[item({ book: { authors: ['Ann Lee', 'Bo Chan'] } })]} />);
    expect(screen.getByText('by Ann Lee, Bo Chan')).toBeTruthy();
  });

  it.each([
    [{ seriesName: 'Dog Man', seriesPosition: 2 }, 'Dog Man #2'],
    [{ seriesName: 'Dog Man', seriesPosition: 2.5 }, 'Dog Man #2.5'],
    [{ seriesName: 'Dog Man', seriesPosition: null }, 'Dog Man'],
  ])('shows the series as %j', (book, text) => {
    render(<Shelves items={[item({ book })]} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows no series line for a standalone book', () => {
    render(<Shelves items={[item({ book: { seriesName: null, seriesPosition: 3 } })]} />);
    expect(screen.queryByText(/#3/)).toBeNull();
  });

  it('shows how far a book being read has got, against its length when that is known', () => {
    render(
      <Shelves
        items={[
          item({ shelf: 'CURRENTLY_READING', currentPage: 120, book: { title: 'Known', pages: 240 } }),
          item({ shelf: 'CURRENTLY_READING', currentPage: 30, book: { title: 'Unknown', pages: null } }),
        ]}
      />,
    );
    expect(screen.getByText('Page 120 of 240')).toBeTruthy();
    expect(screen.getByText('Page 30')).toBeTruthy();
  });

  it('shows no page for a book being read that has none logged, or for a book not being read', () => {
    render(
      <Shelves
        items={[item({ shelf: 'CURRENTLY_READING', currentPage: null }), item({ shelf: 'TO_READ', currentPage: 5 })]}
      />,
    );
    expect(screen.queryByText(/Page/)).toBeNull();
  });

  it('shows a finished book’s stars and finish date', () => {
    render(<Shelves items={[item({ shelf: 'READ', rating: 4, dateRead: '2026-02-14' })]} />);
    const rating = screen.getByRole('img', { name: '4 out of 5 stars' });
    expect(rating.textContent).toBe('★★★★☆');
    expect(screen.getByText('Finished Feb 14, 2026')).toBeTruthy();
  });

  it('leaves out what a finished book does not have', () => {
    render(<Shelves items={[item({ shelf: 'READ', rating: null, dateRead: null })]} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });

  it('says just “Read” on a finished book with no known date', () => {
    render(<Shelves items={[item({ shelf: 'READ', dateRead: null })]} />);
    expect(screen.getByText('Read', { exact: true })).toBeTruthy();
  });

  it('does not show a rating or finish date on a book that is not finished', () => {
    render(<Shelves items={[item({ shelf: 'TO_READ', rating: 5, dateRead: '2026-01-01' })]} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });
});
