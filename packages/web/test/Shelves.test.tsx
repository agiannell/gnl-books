import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetShelfChoices } from '../src/shelfChoices.ts';
import ShelvesInRouter from '../src/Shelves.tsx';
import type { ShelfItem } from '../src/shelfView.ts';
import { shelfItem as item } from './shelfItem.ts';

// Each title is a link, so the list needs a router around it.
const Shelves = ({ items, profileId = 'p-2' }: { items: ShelfItem[]; profileId?: string }) => (
  <MemoryRouter>
    <ShelvesInRouter key={profileId} items={items} profileId={profileId} readerName="Sam" />
  </MemoryRouter>
);

const section = (title: RegExp) => within(screen.getByRole('region', { name: title }));

beforeEach(forgetShelfChoices);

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
    expect(row('With cover').querySelector('img')!.getAttribute('src')).toBe(
      'https://assets.hardcover.app/books/1/cover.jpg',
    );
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
    const titles = (name: RegExp) =>
      section(name)
        .queryAllByRole('listitem')
        .map((li) => li.querySelector('a')?.textContent);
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
    expect(screen.getByText('Page 120 of 240 (50%)')).toBeTruthy();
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

  it.each([
    ['1998', 'Finished 1998'],
    ['1998-06', 'Finished Jun 1998'],
  ])('shows a finish date of %s as given', (dateRead, text) => {
    render(<Shelves items={[item({ shelf: 'READ', dateRead })]} />);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('leaves out what a finished book does not have', () => {
    render(<Shelves items={[item({ shelf: 'READ', rating: null, dateRead: null })]} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });

  it('dates an unrated finished book and shows no stars or word about a rating', () => {
    render(<Shelves items={[item({ shelf: 'READ', rating: null, dateRead: '2026-02-14' })]} />);
    expect(screen.getByText('Finished Feb 14, 2026')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(/★|☆|rating|rated/i)).toBeNull();
  });

  it('names a long title’s link with the whole title', () => {
    const title = 'The Extraordinarily Long and Thoroughly Unhurried Voyage of a Teacup '.repeat(4).trim();
    render(<Shelves items={[item({ book: { title } })]} />);
    expect(screen.getByRole('link', { name: title })).toBeTruthy();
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

const read = (title: string, dateRead: string | null) => item({ shelf: 'READ', dateRead, book: { title } });
const waiting = (title: string, dateAdded = '2026-01-01') => item({ shelf: 'TO_READ', dateAdded, book: { title } });

/** Eleven books: enough for the search box. */
const library = () => [
  item({ shelf: 'CURRENTLY_READING', book: { title: 'Zebra Now' } }),
  item({ shelf: 'CURRENTLY_READING', book: { title: 'Apple Now' } }),
  waiting('Apple Later', '2025-01-01'),
  waiting('Mango Later', '2026-03-01'),
  read('Cherry', '2026-04-01'),
  read('Banana', '2026-02-01'),
  read('Apple Past', '2025-06-01'),
  read('Damson', '2025-05-01'),
  read('Elder', '2024-01-01'),
  read('Fig', null),
  read('Grape', null),
];

const shownTitles = () => screen.queryAllByRole('link').map((link) => link.textContent);
const readTitles = () =>
  section(/^Read \(/)
    .queryAllByRole('link')
    .map((link) => link.textContent);
const searchBox = () => screen.getByRole('searchbox', { name: 'Find on your shelves' });
const sortBox = () => screen.getByRole('combobox', { name: 'Sort' });
const yearSummary = (text: string) => screen.getByText(text, { selector: 'summary' });

describe('the Read shelf by year', () => {
  it('lists the years newest first with their numbers of books, and undated books last', () => {
    render(<Shelves items={library()} />);
    const summaries = [...document.querySelectorAll('summary')].map((summary) => summary.textContent);
    expect(summaries).toEqual(['2026 (2)', '2025 (2)', '2024 (1)', 'Date not known (2)']);
  });

  it('opens only the newest year at first', () => {
    render(<Shelves items={library()} />);
    expect(readTitles()).toEqual(['Cherry', 'Banana']);
  });

  it('opens last year while the new year has no finished books', () => {
    render(<Shelves items={[read('Old', '2001-05-01'), read('Older', '2000-05-01')]} />);
    expect(readTitles()).toEqual(['Old']);
  });

  it('opens the undated books when there are no others', () => {
    render(<Shelves items={[read('Fig', null)]} />);
    expect(readTitles()).toEqual(['Fig']);
  });

  it('keeps a closed first year closed after leaving the shelves', () => {
    const items = library();
    const first = render(<Shelves items={items} />);
    fireEvent.click(yearSummary('2026 (2)'));
    first.unmount();

    render(<Shelves items={items} />);
    expect(readTitles()).toEqual([]);
  });

  it('opens and closes another year', () => {
    render(<Shelves items={library()} />);
    fireEvent.click(yearSummary('2025 (2)'));
    expect(readTitles()).toEqual(['Cherry', 'Banana', 'Apple Past', 'Damson']);
    fireEvent.click(yearSummary('2025 (2)'));
    expect(readTitles()).toEqual(['Cherry', 'Banana']);
  });

  it('closes the first year', () => {
    render(<Shelves items={library()} />);
    fireEvent.click(yearSummary('2026 (2)'));
    expect(readTitles()).toEqual([]);
  });
});

describe('finding a book on the shelves', () => {
  const type = (text: string) => fireEvent.change(searchBox(), { target: { value: text } });

  it('has no search box for ten books', () => {
    render(<Shelves items={library().slice(0, 10)} />);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('shows the matches on all three shelves, opening closed years, and says how many', () => {
    render(<Shelves items={library()} />);
    type('apple');
    expect(shownTitles()).toEqual(['Apple Now', 'Apple Later', 'Apple Past']);
    expect(screen.getByText('3 books found', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Read (1)' })).toBeTruthy();
  });

  it('leaves out a shelf with no match', () => {
    render(<Shelves items={library()} />);
    type('cherry');
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Read (1)']);
    expect(screen.getByText('1 book found', { selector: 'p' })).toBeTruthy();
  });

  it('says when nothing matches', () => {
    render(<Shelves items={library()} />);
    type('walrus');
    expect(screen.getByText('Nothing on Sam’s shelves matches', { selector: 'p' })).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('keeps every year open while searching, and a click then changes nothing', () => {
    render(<Shelves items={library()} />);
    fireEvent.click(yearSummary('2025 (2)'));
    type('apple');
    fireEvent.click(yearSummary('2025 (1)'));
    expect(readTitles()).toEqual(['Apple Past']);
    expect(yearSummary('2025 (1)').getAttribute('aria-disabled')).toBe('true');
    type('');
    expect(readTitles()).toContain('Damson');
  });

  it('takes the years out of the tab order while searching', () => {
    render(<Shelves items={library()} />);
    type('apple');
    expect(yearSummary('2025 (1)').getAttribute('tabindex')).toBe('-1');
    type('');
    expect(yearSummary('2025 (2)').getAttribute('tabindex')).toBeNull();
  });

  it('puts the years back as they were when the search is cleared', () => {
    render(<Shelves items={library()} />);
    type('apple');
    type('');
    expect(readTitles()).toEqual(['Cherry', 'Banana']);
  });

  it('reads out the number found only once the typing pauses', () => {
    vi.useFakeTimers();
    try {
      render(<Shelves items={library()} />);
      const wait = (milliseconds: number) => act(() => void vi.advanceTimersByTime(milliseconds));
      type('a');
      wait(500);
      type('apple');
      wait(500);
      expect(screen.getByRole('status').textContent).toBe('');
      wait(500);
      expect(screen.getByRole('status').textContent).toBe('3 books found');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sorting the shelves', () => {
  const sortBy = (order: string) => fireEvent.change(sortBox(), { target: { value: order } });
  const waitingTitles = () =>
    section(/Want to read/)
      .getAllByRole('link')
      .map((link) => link.textContent);

  it('starts by date', () => {
    render(<Shelves items={library()} />);
    expect((sortBox() as HTMLSelectElement).value).toBe('date');
    expect(waitingTitles()).toEqual(['Mango Later', 'Apple Later']);
  });

  it('sorts Read and Want to read, without year groups, and leaves Reading now alone', () => {
    render(<Shelves items={library()} />);
    sortBy('title');
    expect(readTitles()).toEqual(['Apple Past', 'Banana', 'Cherry', 'Damson', 'Elder', 'Fig', 'Grape']);
    expect(waitingTitles()).toEqual(['Apple Later', 'Mango Later']);
    expect(document.querySelector('summary')).toBeNull();
    expect(shownTitles().slice(0, 2)).toEqual(['Zebra Now', 'Apple Now']);
  });

  it('offers no sorting when no shelf has two books to put in order', () => {
    render(<Shelves items={[read('Cherry', '2026-04-01'), waiting('Mango')]} />);
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('a control whose change moves it', () => {
  // There is no layout here, so the control says where it is: at 100px, then wherever the change left it.
  const moving = (control: Element, to: number) =>
    vi
      .spyOn(control, 'getBoundingClientRect')
      .mockReturnValue({ top: to } as DOMRect)
      .mockReturnValueOnce({ top: 100 } as DOMRect);
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  beforeEach(() => scrollBy.mockClear());

  // The test's own box stands for the page that holds the shelves.
  const renderPage = () => render(<Shelves items={library()} />).container;

  it.each([
    ['a year', () => yearSummary('2026 (2)'), (control: Element) => fireEvent.click(control)],
    ['the search box', searchBox, (control: Element) => fireEvent.change(control, { target: { value: 'apple' } })],
    ['the sort', sortBox, (control: Element) => fireEvent.change(control, { target: { value: 'title' } })],
  ])('keeps %s where it was, on a page made just tall enough', (_what, find, use) => {
    const page = renderPage();
    moving(find(), 300);
    use(find());
    expect(scrollBy).toHaveBeenCalledWith(0, 200);
    expect(page.style.minHeight).toBe(`${200 + window.innerHeight}px`);
  });

  it('keeps the search box where it was when the results are drawn after the typed letter', () => {
    renderPage();
    moving(searchBox(), 300).mockReturnValueOnce({ top: 100 } as DOMRect);
    fireEvent.change(searchBox(), { target: { value: 'apple' } });
    expect(scrollBy).toHaveBeenCalledWith(0, 200);
  });

  it('adds no room when nothing moved', () => {
    const page = renderPage();
    fireEvent.click(yearSummary('2026 (2)'));
    expect(page.style.minHeight).toBe('');
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('lets the room go when the next change does not need it', () => {
    const page = renderPage();
    moving(yearSummary('2026 (2)'), 300);
    fireEvent.click(yearSummary('2026 (2)'));
    fireEvent.click(yearSummary('2025 (2)'));
    expect(page.style.minHeight).toBe('');
  });
});

describe('the choices on the shelves', () => {
  it('come back after leaving the shelves', () => {
    const items = library();
    const first = render(<Shelves items={items} />);
    fireEvent.click(yearSummary('2025 (2)'));
    fireEvent.change(searchBox(), { target: { value: 'an' } });
    fireEvent.change(sortBox(), { target: { value: 'title' } });
    first.unmount();

    render(<Shelves items={items} />);
    expect((searchBox() as HTMLInputElement).value).toBe('an');
    expect((sortBox() as HTMLSelectElement).value).toBe('title');
    fireEvent.change(searchBox(), { target: { value: '' } });
    fireEvent.change(sortBox(), { target: { value: 'date' } });
    expect(readTitles()).toContain('Damson');
  });

  it('are one reader’s own', () => {
    const items = library();
    const shelves = render(<Shelves items={items} />);
    fireEvent.click(yearSummary('2025 (2)'));
    fireEvent.change(searchBox(), { target: { value: 'an' } });
    fireEvent.change(sortBox(), { target: { value: 'title' } });

    shelves.rerender(<Shelves items={items} profileId="p-3" />);
    expect((searchBox() as HTMLInputElement).value).toBe('');
    expect((sortBox() as HTMLSelectElement).value).toBe('date');
    expect(readTitles()).toEqual(['Cherry', 'Banana']);
  });

  it('stop applying a search whose box is gone', () => {
    const items = library();
    const shelves = render(<Shelves items={items} />);
    fireEvent.change(searchBox(), { target: { value: 'cherry' } });

    shelves.rerender(<Shelves items={items.slice(0, 10)} />);
    expect(shownTitles()).toContain('Zebra Now');
  });
});
