import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { createParentSession } from '../src/parentSession.ts';
import { routes } from '../src/routes.tsx';
import { openDayBox } from './dateFields.ts';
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
        readCount: shelf === 'READ' ? 1 : 0,
        reads:
          shelf === 'READ'
            ? [{ __typename: 'Read', id: `r-${i + 1}`, dateStarted: null, dateRead: dateRead ?? null }]
            : [],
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
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { ...api, router };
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
  data: {
    addToShelf: {
      __typename: 'ShelfEntry',
      id: 'e-1',
      shelf,
      rating: null,
      review: null,
      dateStarted: null,
      dateAdded: '2026-12-15',
      dateRead,
      readCount: shelf === 'READ' ? 1 : 0,
      reads: [],
      currentPage: null,
      currentPercent: null,
      book: {
        __typename: 'Book',
        id: 'book-1',
        sourceId: 's-1',
        title: 'Title s-1',
        subtitle: null,
        authors: ['Ann Lee'],
        pages: 200,
        releaseYear: 2019,
        coverUrl: null,
        seriesName: null,
        seriesPosition: null,
        description: null,
      },
    },
  },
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
    expect((await row('With cover')).querySelector('img')!.getAttribute('src')).toBe(
      'https://assets.hardcover.app/books/1/cover.jpg',
    );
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

  it('shows that it is searching while the same words are asked again', async () => {
    renderAt('/p/p-2/search', { SearchBooks: [results(hit('s-1')), () => new Promise(() => {})] });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Searching…')).toBeTruthy();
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
        {
          errors: [
            { message: 'Book search is busy. Try again in a moment', extensions: { code: 'BOOK_SOURCE_RATE_LIMITED' } },
          ],
        },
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
    expect(variablesOf(api, 'AddToShelf')).toEqual([
      { profileId: 'p-2', bookId: 'book-1', shelf: 'CURRENTLY_READING', seenRead: null },
    ]);
  });

  it('offers all three shelves', async () => {
    renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')), ImportBook: imported, AddToShelf: addedAs('READ') });
    const user = await search('title');
    await screen.findByText('Title s-1');
    expect(screen.getByRole('button', { name: 'Want to read' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reading now' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Read' }));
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
    expect((within(row).getByRole('button', { name: 'Read' }) as HTMLButtonElement).disabled).toBe(true);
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
    expect(document.activeElement).toBe(
      screen.getByRole('group', { name: 'Move it from Read to Want to read? It won’t count as read any more.' }),
    );
    expect(variablesOf(api, 'AddToShelf')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Move it' }));
    expect(await screen.findByText('Moved to Want to read')).toBeTruthy();
    expect(variablesOf(api, 'AddToShelf')).toEqual([
      {
        profileId: 'p-2',
        bookId: 'book-1',
        shelf: 'TO_READ',
        seenRead: { id: 'r-1', dateStarted: null, dateRead: null },
      },
    ]);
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
    expect(variablesOf(api, 'AddToShelf')).toEqual([
      { profileId: 'p-2', bookId: 'book-1', shelf: 'CURRENTLY_READING', seenRead: null },
    ]);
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

  const openShelved = async () => {
    const api = renderAt('/p/p-2/search', { SearchShelf: shelfOf(['s-1', 'READ']), SearchBooks: results(hit('s-1')) });
    const user = await search('title');
    await screen.findByText('Title s-1');
    return { api, user, opener: screen.getByRole('button', { name: 'Want to read' }) };
  };

  it('only opens and closes the move question on a double click', async () => {
    const { api, user, opener } = await openShelved();
    await user.dblClick(opener);
    expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull();
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    expect(api.calls.map((c) => c.operationName)).not.toContain('ImportBook');
  });

  it('answers nothing on a second Enter at the move question', async () => {
    const { api, user, opener } = await openShelved();
    opener.focus();
    await user.keyboard('{Enter}{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('group', { name: /^Move it from Read to Want to read\?/ }));
    expect(api.calls.map((c) => c.operationName)).not.toContain('ImportBook');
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
    expect(document.activeElement).toBe(screen.getByRole('group', { name: /^Move it from Read to Reading now\?/ }));
    await user.click(screen.getByRole('button', { name: 'Move it' }));
    await screen.findByText('Moved to Reading now');
    expect(variablesOf(api, 'AddToShelf')).toEqual([
      {
        profileId: 'p-2',
        bookId: 'book-1',
        shelf: 'CURRENTLY_READING',
        seenRead: { id: 'r-1', dateStarted: null, dateRead: null },
      },
    ]);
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
    expect((within(row).getByRole('button', { name: 'Read' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('reads the shelf again before saying that an add met a conflict', async () => {
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const api = renderAt('/p/p-2/search', {
      SearchShelf: [shelfOf(), () => held, shelfOf(['s-1', 'READ'])],
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: { errors: [{ message: 'Changed elsewhere', extensions: { code: 'CONFLICT' } }] },
    });
    const user = await search('title');
    await screen.findByText('Title s-1');

    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    await waitFor(() => expect(variablesOf(api, 'SearchShelf')).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
    release(shelfOf(['s-1', 'READ']));

    expect((await screen.findByRole('alert')).textContent).toBe('Changed elsewhere');
    expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Read');
  });

  it('treats a book added from this search as on the shelf', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchBooks: results(hit('s-1')),
      ImportBook: imported,
      AddToShelf: addedAs('READ'),
    });
    const user = await search('title');
    await screen.findByText('Title s-1');
    await user.click(screen.getByRole('button', { name: 'Read' }));
    await user.click(screen.getByRole('button', { name: 'Just now' }));
    await screen.findByText('Added to Read');
    const row = screen.getByText('Title s-1').closest('li')!;
    expect(row.textContent).toContain('On Sam’s shelf: Read');
    expect((within(row).getByRole('button', { name: 'Read' }) as HTMLButtonElement).disabled).toBe(true);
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
      await user.click(row.getByRole('button', { name: 'Read' }));
      return { api, user, row };
    };
    const sent = (api: ReturnType<typeof fakeApi>) => variablesOf(api, 'AddToShelf');
    const added = { profileId: 'p-2', bookId: 'book-1', shelf: 'READ', seenRead: null };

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
      await user.type(await openDayBox(user, 'Finish date'), '2004-06-01');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Added to Read');
      expect(sent(api)).toEqual([{ ...added, dateRead: '2004-06-01' }]);
    });

    it('asks for the date when none was picked', async () => {
      const { api, user } = await open();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(screen.getByRole('alert').textContent).toBe('Enter the year you finished it');
      expect(sent(api)).toEqual([]);
    });

    it('leaves the book alone on cancel, with focus back on the button', async () => {
      const { api, user, row } = await open();
      await user.click(row.getByRole('button', { name: 'Cancel' }));
      expect(row.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
      expect(document.activeElement).toBe(row.getByRole('button', { name: 'Read' }));
      expect(sent(api)).toEqual([]);
    });

    it('clears an earlier refusal when it asks again', async () => {
      const refused = { errors: [{ message: 'Not that day', extensions: { code: 'BAD_USER_INPUT' } }] };
      const { user, row } = await open({ AddToShelf: refused });
      await user.click(row.getByRole('button', { name: 'Just now' }));
      await row.findByRole('alert');
      await user.click(row.getByRole('button', { name: 'Read' }));
      expect(row.queryByRole('alert')).toBeNull();
    });

    it('puts the last choice first for the next book, with focus on it', async () => {
      const { user } = await open();
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await screen.findByText('Added to Read');
      const next = within(screen.getByText('Title s-2').closest('li')!);
      await user.click(next.getByRole('button', { name: 'Read' }));
      const choices = within(next.getByRole('group', { name: 'When did you finish it?' }))
        .getAllByRole('button')
        .map((button) => button.textContent);
      expect(choices).toEqual(['A while ago', 'Just now', 'Pick a date', 'Cancel']);
      expect(document.activeElement).toBe(next.getByRole('button', { name: 'A while ago' }));
    });

    it('does not prefill a date picked for an earlier book', async () => {
      const { user } = await open();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.type(await openDayBox(user, 'Finish date'), '2004-06-01');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await screen.findByText('Added to Read');
      const next = within(screen.getByText('Title s-2').closest('li')!);
      await user.click(next.getByRole('button', { name: 'Read' }));
      await user.click(next.getByRole('button', { name: 'Pick a date' }));
      expect((next.getByLabelText('Year') as HTMLInputElement).value).toBe('');
    });

    it('is skipped for a book being read now, whose “Finished” saves it as read', async () => {
      const api = renderAt('/p/p-2/search', {
        SearchShelf: shelfOf(['s-1', 'CURRENTLY_READING']),
        SearchBooks: results(hit('s-1')),
        ImportBook: imported,
        AddToShelf: addedAs('READ'),
      });
      const user = await search('title');
      await user.click(await screen.findByRole('button', { name: 'Finished' }));
      await screen.findByText('Moved to Read');
      expect(sent(api)).toEqual([added]);
    });

    it('is asked even for a book with a finish date from an earlier read', async () => {
      const { api } = await open({ SearchShelf: shelfOf(['s-1', 'TO_READ', '2004-06-01']) });
      expect(screen.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
      expect(sent(api)).toEqual([]);
    });
  });

  describe('saying what the shelf buttons do', () => {
    const buttonsOf = async (name: string) =>
      within(await screen.findByRole('group', { name }))
        .getAllByRole('button')
        .map((button) => button.textContent);

    it('offers to add a book that is not on the shelf, naming it', async () => {
      renderAt('/p/p-2/search?q=title', { SearchBooks: results(hit('s-1')) });

      expect(await buttonsOf('Add to shelf Title s-1')).toEqual(['Want to read', 'Reading now', 'Read']);
      expect(screen.getByText('Add to shelf')).toBeTruthy();
    });

    it.each(['TO_READ', 'READ'])('offers to move a book that is on %s, and keeps “Read”', async (shelf) => {
      renderAt('/p/p-2/search?q=title', { SearchShelf: shelfOf(['s-1', shelf]), SearchBooks: results(hit('s-1')) });

      expect(await buttonsOf('Move to Title s-1')).toEqual(['Want to read', 'Reading now', 'Read']);
    });

    it('says “Finished” for a book being read', async () => {
      renderAt('/p/p-2/search?q=title', {
        SearchShelf: shelfOf(['s-1', 'CURRENTLY_READING']),
        SearchBooks: results(hit('s-1')),
      });

      expect(await buttonsOf('Move to Title s-1')).toEqual(['Want to read', 'Reading now', 'Finished']);
    });

    it('says “Add to shelf” while the shelf is loading', async () => {
      renderAt('/p/p-2/search?q=title', {
        SearchShelf: () => new Promise(() => {}),
        SearchBooks: results(hit('s-1')),
      });

      expect(await buttonsOf('Add to shelf Title s-1')).toEqual(['Want to read', 'Reading now', 'Read']);
    });

    it('follows the shelf the book was just added to', async () => {
      renderAt('/p/p-2/search?q=title', {
        SearchBooks: results(hit('s-1')),
        ImportBook: imported,
        AddToShelf: addedAs('CURRENTLY_READING'),
      });
      const user = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Reading now' });
      await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));

      await user.click(button);

      expect(await buttonsOf('Move to Title s-1')).toEqual(['Want to read', 'Reading now', 'Finished']);
    });

    it('stays as it was when a move is refused, until a retry works', async () => {
      const refused = { errors: [{ message: 'Not that book', extensions: { code: 'BAD_USER_INPUT' } }] };
      renderAt('/p/p-2/search?q=title', {
        SearchShelf: shelfOf(['s-1', 'CURRENTLY_READING']),
        SearchBooks: results(hit('s-1')),
        ImportBook: imported,
        AddToShelf: [refused, addedAs('READ')],
      });
      const user = userEvent.setup();
      const finished = await screen.findByRole('button', { name: 'Finished' });
      await waitFor(() => expect((finished as HTMLButtonElement).disabled).toBe(false));

      await user.click(finished);
      await screen.findByRole('alert');
      expect(await buttonsOf('Move to Title s-1')).toEqual(['Want to read', 'Reading now', 'Finished']);

      await waitFor(() => expect((finished as HTMLButtonElement).disabled).toBe(false));
      await user.click(finished);
      await screen.findByText('Moved to Read');
      expect(await buttonsOf('Move to Title s-1')).toEqual(['Want to read', 'Reading now', 'Read']);
    });
  });

  it('does not let a book be shelved before the reader’s shelf has been checked', async () => {
    const api = renderAt('/p/p-2/search', {
      SearchShelf: () => new Promise(() => {}),
      SearchBooks: results(hit('s-1')),
    });
    await search('title');
    await screen.findByText('Title s-1');
    for (const label of ['Want to read', 'Reading now', 'Read']) {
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
    await waitFor(() =>
      expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Read'),
    );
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
              currentPercent: null,
              book: {
                __typename: 'Book',
                id: 'book-1',
                title: 'Title s-1',
                authors: ['Ann Lee'],
                pages: 200,
                coverUrl: null,
                seriesName: null,
                seriesPosition: null,
              },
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

  describe('keeping a search', () => {
    const box = () => screen.getByLabelText(/title, author or isbn/i) as HTMLInputElement;
    const searches = (api: ReturnType<typeof renderAt>) => variablesOf(api, 'SearchBooks');
    const back = (api: ReturnType<typeof renderAt>) => act(() => api.router.navigate(-1));
    const searchAgain = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
      await user.clear(box());
      await user.type(box(), `${words}{Enter}`);
    };

    it('puts the searched words in the address, without moving the page or leaving the box', async () => {
      const api = renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')) });
      const user = userEvent.setup();
      await user.type(box(), '  dog man {Enter}');
      await screen.findByText('Title s-1');
      expect(api.router.state.location.search).toBe('?q=dog+man');
      expect(api.router.state.preventScrollReset).toBe(true);
      expect(document.activeElement).toBe(box());
    });

    it('shows the words and results of an address that is opened', async () => {
      const api = renderAt('/p/p-2/search?q=dog%20man', { SearchBooks: results(hit('s-1')) });
      expect(await screen.findByText('Title s-1')).toBeTruthy();
      expect(box().value).toBe('dog man');
      expect(searches(api)).toEqual([{ query: 'dog man' }]);
    });

    it.each([
      ['no words', ''],
      ['blank words', '?q=%20%20'],
      ['words over the limit', `?q=${'a'.repeat(201)}`],
    ])('shows the empty page and sends nothing for an address with %s', async (_case, search) => {
      const api = renderAt(`/p/p-2/search${search}`, {});
      await waitFor(() => expect(api.calls.map((call) => call.operationName)).toContain('SearchShelf'));
      expect(box().value).toBe('');
      expect(screen.queryByText(/searching|no books found/i)).toBeNull();
      expect(searches(api)).toEqual([]);
    });

    it('goes back to an earlier search at once, without asking again', async () => {
      const api = renderAt('/p/p-2/search', { SearchBooks: [results(hit('s-1')), results(hit('s-2'))] });
      const user = await search('first');
      await screen.findByText('Title s-1');
      await searchAgain(user, 'second');
      await screen.findByText('Title s-2');
      await back(api);
      expect(screen.getByText('Title s-1')).toBeTruthy();
      expect(screen.queryByText('Title s-2')).toBeNull();
      expect(box().value).toBe('first');
      expect(searches(api)).toHaveLength(2);
    });

    it('asks the catalog again when Search is pressed for words answered earlier', async () => {
      renderAt('/p/p-2/search', {
        SearchBooks: [results(hit('s-1')), results(hit('s-2')), results(hit('s-3'))],
      });
      const user = await search('first');
      await screen.findByText('Title s-1');
      await searchAgain(user, 'second');
      await screen.findByText('Title s-2');
      await searchAgain(user, 'first');
      expect(await screen.findByText('Title s-3')).toBeTruthy();
    });

    it('adds no step for the Back button when the same words are searched again', async () => {
      const api = renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')) });
      const user = await search('title');
      await screen.findByText('Title s-1');
      await user.click(screen.getByRole('button', { name: 'Search' }));
      await waitFor(() => expect(searches(api)).toHaveLength(2));
      await back(api);
      expect(api.router.state.location.search).toBe('');
      expect(box().value).toBe('');
      expect(screen.queryByText('Title s-1')).toBeNull();
    });

    it('adds one step for two presses that land before the page is redrawn', async () => {
      const api = renderAt('/p/p-2/search', { SearchBooks: results(hit('s-1')) });
      const user = userEvent.setup();
      await user.type(box(), 'title');
      await act(async () => {
        box().form!.requestSubmit();
        box().form!.requestSubmit();
      });
      await screen.findByText('Title s-1');
      await back(api);
      expect(api.router.state.location.search).toBe('');
    });

    it('never lets a late answer replace a newer search', async () => {
      let answerFirst = (_reply: unknown) => {};
      renderAt('/p/p-2/search', {
        SearchBooks: [() => new Promise((resolve) => (answerFirst = resolve)), results(hit('s-2'))],
      });
      const user = await search('first');
      await searchAgain(user, 'second');
      await screen.findByText('Title s-2');
      await act(async () => answerFirst(results(hit('s-1'))));
      expect(screen.getByText('Title s-2')).toBeTruthy();
      expect(screen.queryByText('Title s-1')).toBeNull();
    });

    it('goes back to the results from before a failed search', async () => {
      const refused = {
        errors: [{ message: 'Book search is busy', extensions: { code: 'BOOK_SOURCE_RATE_LIMITED' } }],
      };
      const api = renderAt('/p/p-2/search', { SearchBooks: [results(hit('s-1')), refused] });
      const user = await search('first');
      await screen.findByText('Title s-1');
      await searchAgain(user, 'second');
      await screen.findByRole('alert');
      expect(screen.queryByText('Title s-1')).toBeNull();
      await back(api);
      expect(screen.getByText('Title s-1')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps the search through “Add it yourself” and back', async () => {
      renderAt('/p/p-2/search?q=title', { SearchBooks: results(hit('s-1')) });
      const user = userEvent.setup();
      await screen.findByText('Title s-1');
      await user.click(screen.getByRole('link', { name: 'Add it yourself' }));
      await user.click(await screen.findByRole('link', { name: 'Back to search' }));
      expect(screen.getByText('Title s-1')).toBeTruthy();
      expect(box().value).toBe('title');
    });

    it('links to the page of a book right after adding it', async () => {
      renderAt('/p/p-2/search?q=title', { SearchBooks: results(hit('s-1')), ImportBook: imported, AddToShelf: added });
      const user = userEvent.setup();
      await screen.findByText('Title s-1');
      expect(screen.queryByRole('link', { name: /open the book/i })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Want to read' }));
      const link = await screen.findByRole('link', { name: 'Open the book: Title s-1' });
      expect(link.getAttribute('href')).toBe('/p/p-2/book/book-1');
    });

    it('links to the page of a book that was on the shelf already', async () => {
      renderAt('/p/p-2/search?q=title', { SearchShelf: shelfOf(['s-1', 'READ']), SearchBooks: results(hit('s-1')) });
      const link = await screen.findByRole('link', { name: 'Open the book: Title s-1' });
      expect(link.getAttribute('href')).toBe('/p/p-2/book/book-1');
    });

    it('asks the catalog once when a book is added while a search is out', async () => {
      let answerAdd = (_reply: unknown) => {};
      let answerSearch = (_reply: unknown) => {};
      const api = renderAt('/p/p-2/search?q=first', {
        SearchBooks: [results(hit('s-1')), () => new Promise((resolve) => (answerSearch = resolve)), results()],
        ImportBook: imported,
        AddToShelf: () => new Promise((resolve) => (answerAdd = resolve)),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      await searchAgain(user, 'second');
      await act(async () => {
        answerAdd(added);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await act(async () => answerSearch(results(hit('s-2'))));
      expect(await screen.findByText('Title s-2')).toBeTruthy();
      expect(searches(api)).toHaveLength(2);
    });

    describe('leaving after an add, before the next page has answered', () => {
      const entry = addedAs('CURRENTLY_READING').data.addToShelf;
      const older = { ...entry, id: 'e-0', book: { ...entry.book, id: 'book-0', sourceId: 's-0', title: 'Old book' } };
      const waiting = { ...entry, shelf: 'TO_READ' };
      const profile = (...shelf: unknown[]) => ({ __typename: 'Profile', id: 'p-2', name: 'Sam', shelf });
      const never = () => new Promise(() => {});

      const addFromSearch = async (start: string, before: unknown[], handlers: Parameters<typeof fakeApi>[0]) => {
        const api = renderAt(start, {
          SearchShelf: [{ data: { profile: profile(...before) } }, never],
          SearchBooks: results(hit('s-1')),
          ImportBook: imported,
          AddToShelf: addedAs('CURRENTLY_READING'),
          ...handlers,
        });
        const user = userEvent.setup();
        await screen.findByRole('heading', { level: 1 });
        await act(() => api.router.navigate('/p/p-2/search?q=title'));
        await user.click(await screen.findByRole('button', { name: 'Reading now' }));
        await screen.findByRole('status');
        return { api, user };
      };

      it.each([
        ['added', [older]],
        ['moved', [older, waiting]],
      ])('lists a book %s from search first on the shelves', async (_how, before) => {
        const family = { __typename: 'Family', id: 'f-1', today: '2026-12-15' };
        const saved = { ...profile(...before), emoji: null, color: null, goal: null };
        const { user } = await addFromSearch('/p/p-2', before, {
          ProfilePage: [{ data: { family, profile: saved } }, never],
        });
        await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));
        const shown = screen.getAllByText(/^(Old book|Title s-1)$/).map((title) => title.textContent);
        expect(shown).toEqual(['Title s-1', 'Old book']);
      });

      it('still shows another book’s page of that reader', async () => {
        const { api } = await addFromSearch('/p/p-2/book/book-0', [older], {
          BookPage: [{ data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: older } } }, never],
        });
        await act(() => api.router.navigate('/p/p-2/book/book-0'));
        expect(screen.getByRole('heading', { level: 1, name: 'Old book' })).toBeTruthy();
      });
    });

    it('shows a book added before as on the shelf when the reader goes back', async () => {
      const api = renderAt('/p/p-2/search?q=title', {
        SearchShelf: [shelfOf(), () => new Promise(() => {})],
        SearchBooks: results(hit('s-1')),
        ImportBook: imported,
        AddToShelf: added,
      });
      const user = userEvent.setup();
      await screen.findByText('Title s-1');
      await user.click(screen.getByRole('button', { name: 'Want to read' }));
      await screen.findByText('Added to Want to read');
      await act(() => api.router.navigate('/p/p-2/add'));
      await back(api);
      expect(screen.getByText('Title s-1').closest('li')!.textContent).toContain('On Sam’s shelf: Want to read');
    });
  });
});
