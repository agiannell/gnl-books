import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';

/** The reader's shelf as the search page asks for it: a catalog id, shelf and finish date per entry. */
const shelfOf = (...entries: [string | null, string, string?][]) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      shelf: entries.map(([sourceId, shelf, dateRead], i) => ({
        __typename: 'ShelfEntry',
        id: `e-${i + 1}`,
        shelf,
        dateRead: dateRead ?? null,
        book: { __typename: 'Book', id: `book-${i + 1}`, sourceId },
      })),
    },
  },
});

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ SearchShelf: shelfOf(), ...finishReads, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  // Only the pages, not App: App adds the sign-in gate, which is tested on its own.
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return api;
};

const hit = (sourceId: string | null, over: Record<string, unknown> = {}) => ({
  __typename: 'Book',
  sourceId,
  title: `Title ${sourceId}`,
  authors: ['Ann Lee'],
  pages: 200,
  releaseYear: 2019,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
  ...over,
});

const results = (...books: unknown[]) => ({ data: { searchBooks: books } });
const imported = { data: { importBook: { __typename: 'Book', id: 'book-1' } } };
/** The API's reply to AddToShelf: the entry, on the shelf it was asked to go to. */
const addedAs = (shelf: string, dateRead: string | null = null) => ({
  data: { addToShelf: { __typename: 'ShelfEntry', id: 'e-1', shelf, rating: null, dateRead, currentPage: null } },
});
const added = addedAs('TO_READ');

const variablesOf = (api: ReturnType<typeof fakeApi>, operationName: string) =>
  api.calls.flatMap((call, i) => (call.operationName === operationName ? [api.variables[i]] : []));

const search = async (text: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/title, author or isbn/i), text);
  await user.click(screen.getByRole('button', { name: 'Search' }));
  return user;
};

describe('SearchPage', () => {
  it('searches for the trimmed words and lists each book with its details', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchBooks: results(hit('s-1', { title: 'Dog Man', seriesName: 'Dog Man', seriesPosition: 1 })),
    });
    await search('  dog man  ');
    expect(await screen.findByText('Dog Man', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByText('by Ann Lee')).toBeTruthy();
    expect(screen.getByText('Dog Man #1')).toBeTruthy();
    expect(screen.getByText('2019 · 200 pages')).toBeTruthy();
    expect(variablesOf(api, 'SearchBooks')).toEqual([{ query: 'dog man' }]);
  });

  it('shows each hit’s cover, and a plain tile for a hit without one', async () => {
    renderAt('/p/p-2/search', {
      SearchBooks: results(
        hit('s-1', { title: 'With cover', coverUrl: 'https://assets.hardcover.app/books/1/cover.jpg' }),
        hit('s-2', { title: 'No cover', coverUrl: null }),
      ),
    });
    await search('covers');
    const row = async (title: string) => (await screen.findByText(title)).closest('li')!;
    expect((await row('With cover')).querySelector('img')!.getAttribute('src')).toBe('https://assets.hardcover.app/books/1/cover.jpg');
    expect((await row('No cover')).querySelector('img')).toBeNull();
  });

  it('says nothing about results before a search, and says so when there are none', async () => {
    renderAt('/p/p-2/search', { SearchBooks: results() });
    expect(screen.queryByText(/no books found/i)).toBeNull();
    await search('zzzz');
    expect(await screen.findByText('No books found for “zzzz”.')).toBeTruthy();
  });

  it('asks the catalog again when the same words are searched twice', async () => {
    const api = renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')) });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(api.calls.filter((c) => c.operationName === 'SearchBooks')).toHaveLength(2));
  });

  it('names the words that were searched, not what has been typed since', async () => {
    renderAt('/p/p-2/search', { SearchBooks: results() });
    const user = await search('  zzzz  ');
    await screen.findByText('No books found for “zzzz”.');
    await user.type(screen.getByLabelText(/title, author or isbn/i), ' and more');
    expect(screen.getByText('No books found for “zzzz”.')).toBeTruthy();
  });

  it('clears an earlier error once a search works', async () => {
    renderAt('/p/p-2/search', {
      SearchBooks: [{ errors: [{ message: 'Book search is unavailable right now' }] }, results(hit('s-1'))],
    });
    const user = await search('title');
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('Title s-1');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not search for blank words', async () => {
    const api = renderAt('/p/p-2/search', { SearchBooks: results() });
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Search' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await user.type(screen.getByLabelText(/title, author or isbn/i), '   ');
    expect(button.disabled).toBe(true);
    expect(variablesOf(api, 'SearchBooks')).toEqual([]);
  });

  it('shows the API’s message when the search fails, and nothing from an earlier search', async () => {
    renderAt('/p/p-2/search', {
      SearchBooks: [
        results(hit('s-1')),
        { errors: [{ message: 'Book search is busy. Try again in a moment', extensions: { code: 'BOOK_SOURCE_RATE_LIMITED' } }] },
      ],
    });
    const user = await search('first');
    await screen.findByText('Title s-1');
    await user.clear(screen.getByLabelText(/title, author or isbn/i));
    await user.type(screen.getByLabelText(/title, author or isbn/i), 'second');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Book search is busy');
  });

  it('imports the book, then shelves it for the reader in the address', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: addedAs('CURRENTLY_READING'),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Reading now' }));
    expect((await screen.findByRole('status')).textContent).toBe('Added to Reading now');
    expect(variablesOf(api, 'ImportBook')).toEqual([{ sourceId: 's-1' }]);
    expect(variablesOf(api, 'AddToShelf')).toEqual([{ profileId: 'p-2', bookId: 'book-1', shelf: 'CURRENTLY_READING' }]);
  });

  it('offers all three shelves', async () => {
    renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')), ImportBook: imported, AddToShelf: addedAs('READ') });
    const user = await search('title');
    await screen.findByText('Title s-1');
    expect(screen.getByRole('button', { name: 'Want to read' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reading now' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Already read' }));
    await user.click(screen.getByRole('button', { name: 'Just now' }));
    expect((await screen.findByRole('status')).textContent).toBe('Added to Read');
  });

  it('marks a hit the reader already has, with the shelf it is on', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'READ']),
      SearchBooks: results(hit('s-1'), hit('s-2')),
    });
    await search('title');
    const row = (await screen.findByText('Title s-1')).closest('li')!;
    expect(row.textContent).toContain('On Sam’s shelf: Read');
    expect((within(row).getByRole('button', { name: 'Already read' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Title s-2').closest('li')!.textContent).not.toContain('On Sam’s shelf');
    expect(variablesOf(api, 'SearchShelf')).toContainEqual({ id: 'p-2' });
  });

  it('asks before moving a book the reader already has, and moves it once confirmed', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'READ']),
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: addedAs('TO_READ'),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    expect(screen.getByRole('status').textContent).toBe('Move it from Read to Want to read? It won’t count as read any more.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move it' }));
    expect(variablesOf(api, 'AddToShelf')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Move it' }));
    expect(await screen.findByText('Moved to Want to read')).toBeTruthy();
    expect(variablesOf(api, 'AddToShelf')).toEqual([{ profileId: 'p-2', bookId: 'book-1', shelf: 'TO_READ' }]);
    const row = screen.getByText('Title s-1').closest('li')!;
    expect(row.textContent).toContain('On Sam’s shelf: Want to read');
    expect(row.contains(document.activeElement)).toBe(true);
    expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull();
  });

  it('moves a book forward without asking', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'TO_READ']),
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: addedAs('CURRENTLY_READING'),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Reading now' }));
    expect((await screen.findByRole('status')).textContent).toBe('Moved to Reading now');
    expect(variablesOf(api, 'AddToShelf')).toEqual([{ profileId: 'p-2', bookId: 'book-1', shelf: 'CURRENTLY_READING' }]);
    expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Reading now');
  });

  it('leaves the book where it is when the move is cancelled, and gives focus back', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'READ']),
      SearchBooks: results(hit('s-1')),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Want to read' }));
    expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Read');
    expect(api.calls.map((c) => c.operationName)).not.toContain('AddToShelf');
  });

  it('moves to the shelf picked last when the choice changes while asking', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'READ']),
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: addedAs('CURRENTLY_READING'),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    await user.click(screen.getByRole('button', { name: 'Reading now' }));
    expect(screen.getByRole('status').textContent).toMatch(/^Move it from Read to Reading now\?/);
    await user.click(screen.getByRole('button', { name: 'Move it' }));
    await screen.findByText('Moved to Reading now');
    expect(variablesOf(api, 'AddToShelf')).toEqual([{ profileId: 'p-2', bookId: 'book-1', shelf: 'CURRENTLY_READING' }]);
  });

  it('keeps the book on its shelf when a confirmed move fails, and checks the shelf again', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: shelfOf(['s-1', 'READ']),
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: { errors: [{ message: 'Profile or book not found', extensions: { code: 'NOT_FOUND' } }] },
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    await user.click(screen.getByRole('button', { name: 'Move it' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Profile or book not found');
    const row = screen.getByText('Title s-1').closest('li')!;
    expect(row.textContent).toContain('On Sam’s shelf: Read');
    await waitFor(() => expect(variablesOf(api, 'SearchShelf')).toHaveLength(2));
    await waitFor(() =>
      expect((within(row).getByRole('button', { name: 'Want to read' }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect((within(row).getByRole('button', { name: 'Already read' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('treats a book added from this search as on the shelf', async () => {
    const api = renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')), ImportBook: imported, AddToShelf: addedAs('READ') });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Already read' }));
    await user.click(screen.getByRole('button', { name: 'Just now' }));
    await screen.findByText('Added to Read');
    const row = screen.getByText('Title s-1').closest('li')!;
    expect(row.textContent).toContain('On Sam’s shelf: Read');
    expect((within(row).getByRole('button', { name: 'Already read' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    expect(screen.getByRole('button', { name: 'Move it' })).toBeTruthy();
    expect(variablesOf(api, 'AddToShelf')).toHaveLength(1);
  });

  describe('asking when a book was finished', () => {
    const open = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderAt('/p/p-2/search', {
        SearchBooks: results(hit('s-1'), hit('s-2')),
        ImportBook: imported,
        AddToShelf: addedAs('READ'),
        ...handlers,
      });
      const user = await search('title');
      const row = within((await screen.findByText('Title s-1')).closest('li')!);
      await user.click(row.getByRole('button', { name: 'Already read' }));
      return { api, user, row };
    };
    const sent = (api: ReturnType<typeof fakeApi>) => variablesOf(api, 'AddToShelf');
    const added = { profileId: 'p-2', bookId: 'book-1', shelf: 'READ' };

    it('adds nothing until answered, and focuses the first choice', async () => {
      const { api, row } = await open();
      expect(row.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
      expect(document.activeElement).toBe(row.getByRole('button', { name: 'Just now' }));
      expect(sent(api)).toEqual([]);
    });

    it.each([
      ['Just now', {}],
      ['A while ago', { dateUnknown: true }],
    ])('sends what “%s” means', async (choice, finish) => {
      const { api, user } = await open();
      await user.click(screen.getByRole('button', { name: choice }));
      await screen.findByText('Added to Read');
      expect(sent(api)).toEqual([{ ...added, ...finish }]);
    });

    it('sends a picked date', async () => {
      const { api, user } = await open();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.type(screen.getByLabelText('Date finished'), '2004-06-01');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Added to Read');
      expect(sent(api)).toEqual([{ ...added, dateRead: '2004-06-01' }]);
    });

    it('asks for the date when none was picked', async () => {
      const { api, user } = await open();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(screen.getByRole('alert').textContent).toBe('Pick the day you finished it');
      expect(sent(api)).toEqual([]);
    });

    it('leaves the book alone on cancel, with focus back on the button', async () => {
      const { api, user, row } = await open();
      await user.click(row.getByRole('button', { name: 'Cancel' }));
      expect(row.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
      expect(document.activeElement).toBe(row.getByRole('button', { name: 'Already read' }));
      expect(sent(api)).toEqual([]);
    });

    it('clears an earlier refusal when it asks again', async () => {
      const refused = { errors: [{ message: 'Not that day', extensions: { code: 'BAD_USER_INPUT' } }] };
      const { user, row } = await open({ AddToShelf: refused });
      await user.click(row.getByRole('button', { name: 'Just now' }));
      await row.findByRole('alert');
      await user.click(row.getByRole('button', { name: 'Already read' }));
      expect(row.queryByRole('alert')).toBeNull();
    });

    it('puts the last choice first for the next book, with focus on it', async () => {
      const { user } = await open();
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await screen.findByText('Added to Read');
      const next = within(screen.getByText('Title s-2').closest('li')!);
      await user.click(next.getByRole('button', { name: 'Already read' }));
      const choices = within(next.getByRole('group')).getAllByRole('button').map((button) => button.textContent);
      expect(choices).toEqual(['A while ago', 'Just now', 'Pick a date', 'Cancel']);
      expect(document.activeElement).toBe(next.getByRole('button', { name: 'A while ago' }));
    });

    it('does not prefill a date picked for an earlier book', async () => {
      const { user } = await open();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.type(screen.getByLabelText('Date finished'), '2004-06-01');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Added to Read');
      const next = within(screen.getByText('Title s-2').closest('li')!);
      await user.click(next.getByRole('button', { name: 'Already read' }));
      await user.click(next.getByRole('button', { name: 'Pick a date' }));
      expect((next.getByLabelText('Date finished') as HTMLInputElement).value).toBe('');
    });

    it.each([
      ['a book being read now', shelfOf(['s-1', 'CURRENTLY_READING'])],
      ['a book that already has a finish date', shelfOf(['s-1', 'TO_READ', '2004-06-01'])],
    ])('is skipped for %s', async (_name, shelf) => {
      const { api } = await open({ SearchShelf: shelf });
      await screen.findByText('Moved to Read');
      expect(sent(api)).toEqual([added]);
    });

    it('is skipped once this page has given the book a finish date', async () => {
      const { api, user, row } = await open({
        AddToShelf: [addedAs('READ', '2026-11-10'), addedAs('TO_READ', '2026-11-10'), addedAs('READ', '2026-11-10')],
      });
      await user.click(row.getByRole('button', { name: 'Just now' }));
      await row.findByText('Added to Read');
      await user.click(row.getByRole('button', { name: 'Want to read' }));
      await user.click(row.getByRole('button', { name: 'Move it' }));
      await row.findByText('Moved to Want to read');
      await user.click(row.getByRole('button', { name: 'Already read' }));
      await row.findByText('Moved to Read');
      expect(sent(api)).toHaveLength(3);
    });
  });

  it('does not let a book be shelved before the reader’s shelf has been checked', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: () => new Promise(() => {}),
      SearchBooks: results(hit('s-1')),
    });
    await search('title');
    await screen.findByText('Title s-1');
    for (const label of ['Want to read', 'Reading now', 'Already read']) {
      expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(api.calls.map((c) => c.operationName)).not.toContain('ImportBook');
  });

  it('still searches when the reader’s shelf cannot be loaded, and adds once it loads again', async () => {
    renderAt('/p/p-2/search', {
      SearchShelf: [{ errors: [{ message: 'Database unavailable' }] }, shelfOf(['s-1', 'READ'])],
      SearchBooks: results(hit('s-1')),
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/can’t be added until it loads/);
    const user = await search('title');
    await screen.findByText('Title s-1');
    expect((screen.getByRole('button', { name: 'Want to read' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Read'));
    expect((screen.getByRole('button', { name: 'Want to read' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows Not found for a reader the API does not know', async () => {
    renderAt('/p/p-9/search', { SearchShelf: { data: { profile: null } } });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.queryByLabelText(/title, author or isbn/i)).toBeNull();
  });

  it('reports a failed add on that book and lets the reader try again', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchBooks: results(hit('s-1'), hit('s-2')),
      ImportBook: imported,
      AddToShelf: [{ errors: [{ message: 'Profile or book not found', extensions: { code: 'NOT_FOUND' } }] }, added],
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getAllByRole('button', { name: 'Want to read' })[0]!);
    expect((await screen.findByRole('alert')).textContent).toContain('Profile or book not found');
    // The other book is untouched, and the failed one can be tried again once the shelf is checked again.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    const retry = screen.getAllByRole('button', { name: 'Want to read' })[0] as HTMLButtonElement;
    await waitFor(() => expect(retry.disabled).toBe(false));
    await user.click(retry);
    expect((await screen.findByRole('status')).textContent).toBe('Added to Want to read');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.calls.filter((c) => c.operationName === 'AddToShelf')).toHaveLength(2);
  });

  it('cannot shelve a hit that has no catalog id', async () => {
    renderAt('/p/p-2/search', { SearchBooks: results(hit(null)) });
    await search('title');
    await screen.findByText('Title null');
    for (const button of screen.getAllByRole('button', { name: /read/i })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('shows the new book on the shelves when the reader goes back', async () => {
    const emptyProfile = {
      data: {
        family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
        profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: null, color: null, goal: null, shelf: [] },
      },
    };
    const withBook = {
      data: {
        ...emptyProfile.data,
        profile: {
          ...emptyProfile.data.profile,
          shelf: [
            {
              __typename: 'ShelfEntry',
              id: 'e-1',
              shelf: 'TO_READ',
              rating: null,
              dateRead: null,
              currentPage: null,
              book: { __typename: 'Book', id: 'book-1', title: 'Title s-1', authors: ['Ann Lee'], pages: 200, coverUrl: null, seriesName: null, seriesPosition: null },
            },
          ],
        },
      },
    };
    renderAt('/p/p-2', {
      ProfilePage: [emptyProfile, withBook],
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: added,
    });
    const user = userEvent.setup();
    await screen.findByText('Want to read (0)');
    await user.click(screen.getByRole('link', { name: 'Find a book' }));
    await user.type(await screen.findByLabelText(/title, author or isbn/i), 'title');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('button', { name: 'Want to read' }));
    await screen.findByRole('status');
    await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));
    expect(await screen.findByText('Want to read (1)')).toBeTruthy();
  });
});
