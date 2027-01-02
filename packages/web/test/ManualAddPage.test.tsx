import { ApolloProvider, useQuery } from '@apollo/client/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { FamilyDocument } from '../src/queries.generated.ts';
import { routes } from '../src/routes.tsx';
import { openDayBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';
import { box, expectNoBoxRefused, expectRefusedAt, REFUSED_BOXES, replaceText } from './refusedBoxes.ts';

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return api;
};

const made = { data: { addManualBook: { __typename: 'Book', id: 'book-9' } } };
const shelved = {
  data: {
    addToShelf: {
      __typename: 'ShelfEntry',
      id: 'e-1',
      shelf: 'TO_READ',
      rating: null,
      review: null,
      dateStarted: null,
      dateAdded: '2026-12-15',
      dateRead: null,
      readCount: 0,
      reads: [],
      currentPage: null,
      currentPercent: null,
      book: {
        __typename: 'Book',
        id: 'book-9',
        sourceId: null,
        title: 'Our Zine',
        subtitle: null,
        authors: ['Sam'],
        pages: null,
        releaseYear: null,
        coverUrl: null,
        seriesName: null,
        seriesPosition: null,
        description: null,
      },
    },
  },
};

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const fill = async (user: ReturnType<typeof userEvent.setup>, values: Record<string, string>) => {
  if (values.title) await user.type(field(/^title/i), values.title);
  if (values.authors) await user.type(field(/^authors/i), values.authors);
  if (values.pages) await user.type(field(/^pages/i), values.pages);
  if (values.year) await user.type(field(/^year/i), values.year);
};
const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Add book' }));

describe('ManualAddPage', () => {
  it('saves the book with its authors split and numbers parsed, then shelves it for the reader in the address', async () => {
    const api = renderAt('/p/p-2/add', { AddManualBook: made, AddToShelf: shelved });
    const user = userEvent.setup();
    await fill(user, { title: '  Our Family Cookbook ', authors: 'Ann Lee,  Bo Lee, ,', pages: '120', year: '2020' });
    await user.selectOptions(screen.getByLabelText('Shelf'), 'Reading now');
    await submit(user);
    expect((await screen.findByRole('status')).textContent).toBe('Added “Our Family Cookbook” to Reading now');
    expect(api.calls.map((c) => c.operationName)).toEqual(['AddManualBook', 'AddToShelf']);
    expect(api.variables[0]).toEqual({
      input: { title: 'Our Family Cookbook', authors: ['Ann Lee', 'Bo Lee'], pages: 120, releaseYear: 2020 },
    });
    expect(api.variables[1]).toEqual({
      profileId: 'p-2',
      bookId: 'book-9',
      shelf: 'CURRENTLY_READING',
      seenRead: null,
    });
  });

  it('sends null for pages and year left empty, and clears the form after an add', async () => {
    const api = renderAt('/p/p-2/add', { AddManualBook: made, AddToShelf: shelved });
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam' });
    await submit(user);
    await screen.findByRole('status');
    expect(api.variables[0]).toEqual({ input: { title: 'Zine', authors: ['Cam'], pages: null, releaseYear: null } });
    expect([field(/^title/i).value, field(/^authors/i).value, field(/^pages/i).value, field(/^year/i).value]).toEqual([
      '',
      '',
      '',
      '',
    ]);
  });

  it.each([
    ['no title', { authors: 'Cam' }, 'Give the book a title'],
    ['no author', { title: 'Zine' }, 'Give at least one author'],
    ['only commas for authors', { title: 'Zine', authors: ' , ,' }, 'Give at least one author'],
    ['pages that are not a number', { title: 'Zine', authors: 'Cam', pages: '12x' }, 'Pages must be a whole number'],
    ['a year that is not a number', { title: 'Zine', authors: 'Cam', year: '19.5' }, 'Year must be a whole number'],
  ])('asks before sending anything for %s', async (_name, values, message) => {
    const api = renderAt('/p/p-2/add', {});
    const user = userEvent.setup();
    await fill(user, values);
    await submit(user);
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(api.calls).toEqual([]);
  });

  it('shows the API’s message when saving the book fails, and keeps what was typed', async () => {
    const api = renderAt('/p/p-2/add', {
      AddManualBook: { errors: [{ message: 'Pages must be 1 to 20000', extensions: { code: 'BAD_USER_INPUT' } }] },
    });
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam', pages: '99999' });
    await submit(user);
    expect((await screen.findByRole('alert')).textContent).toContain('Pages must be 1 to 20000');
    expect(field(/^title/i).value).toBe('Zine');
    expect(api.calls.map((c) => c.operationName)).toEqual(['AddManualBook']);
  });

  it('does not save the book twice when only shelving failed and the reader tries again', async () => {
    const api = renderAt('/p/p-2/add', {
      AddManualBook: made,
      AddToShelf: [{ errors: [{ message: 'Profile or book not found', extensions: { code: 'NOT_FOUND' } }] }, shelved],
    });
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam' });
    await submit(user);
    expect((await screen.findByRole('alert')).textContent).toContain('Profile or book not found');
    await submit(user);
    expect((await screen.findByRole('status')).textContent).toBe('Added “Zine” to Want to read');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.calls.map((c) => c.operationName)).toEqual(['AddManualBook', 'AddToShelf', 'AddToShelf']);
  });

  it('reads the page’s data again before saying that shelving met a conflict', async () => {
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const family = { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } };
    const api = fakeApi({
      Family: [family, () => held],
      AddManualBook: made,
      AddToShelf: { errors: [{ message: 'Changed elsewhere', extensions: { code: 'CONFLICT' } }] },
    });
    const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
    const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/p/p-2/add'] });
    // Stands in for the header, which is what reads the family in the app.
    const Header = () => (useQuery(FamilyDocument), null);
    render(
      <ApolloProvider client={client}>
        <Header />
        <RouterProvider router={router} />
      </ApolloProvider>,
    );
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam' });

    await submit(user);
    await waitFor(() => expect(api.calls.filter((c) => c.operationName === 'Family')).toHaveLength(2));
    expect(screen.queryByRole('alert')).toBeNull();
    release(family);

    expect((await screen.findByRole('alert')).textContent).toBe('Changed elsewhere');
    expect(field(/^title/i).value).toBe('Zine');
  });

  it('treats the same details typed again after a successful add as a new book', async () => {
    const api = renderAt('/p/p-2/add', {
      AddManualBook: [made, { data: { addManualBook: { __typename: 'Book', id: 'book-10' } } }],
      AddToShelf: shelved,
    });
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam' });
    await submit(user);
    await screen.findByRole('status');
    await fill(user, { title: 'Zine', authors: 'Cam' });
    await submit(user);
    await screen.findByRole('status');
    expect(api.calls.map((c) => c.operationName)).toEqual([
      'AddManualBook',
      'AddToShelf',
      'AddManualBook',
      'AddToShelf',
    ]);
    expect(api.variables[3]).toEqual({ profileId: 'p-2', bookId: 'book-10', shelf: 'TO_READ', seenRead: null });
  });

  it('saves a new book when the details changed after a failed shelving', async () => {
    const api = renderAt('/p/p-2/add', {
      AddManualBook: [made, { data: { addManualBook: { __typename: 'Book', id: 'book-10' } } }],
      AddToShelf: [{ errors: [{ message: 'nope' }] }, shelved],
    });
    const user = userEvent.setup();
    await fill(user, { title: 'Zine', authors: 'Cam' });
    await submit(user);
    await screen.findByRole('alert');
    await user.type(field(/^title/i), ' 2');
    await submit(user);
    await screen.findByRole('status');
    expect(api.calls.map((c) => c.operationName)).toEqual([
      'AddManualBook',
      'AddToShelf',
      'AddManualBook',
      'AddToShelf',
    ]);
    expect(api.variables[3]).toEqual({ profileId: 'p-2', bookId: 'book-10', shelf: 'TO_READ', seenRead: null });
  });

  describe('a book already read', () => {
    const addRead = async () => {
      const api = renderAt('/p/p-2/add', { AddManualBook: made, AddToShelf: shelved });
      const user = userEvent.setup();
      await fill(user, { title: 'Zine', authors: 'Cam' });
      await user.selectOptions(screen.getByLabelText('Shelf'), 'Read');
      await submit(user);
      return { api, user };
    };
    const names = (api: ReturnType<typeof fakeApi>) => api.calls.map((c) => c.operationName);

    it('saves nothing until the reader says when', async () => {
      const { api } = await addRead();
      expect(screen.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
      expect(api.calls).toEqual([]);
    });

    it('saves and shelves it with the answer', async () => {
      const { api, user } = await addRead();
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      expect((await screen.findByRole('status')).textContent).toBe('Added “Zine” to Read');
      expect(names(api)).toEqual(['AddManualBook', 'AddToShelf']);
      expect(api.variables[1]).toEqual({
        profileId: 'p-2',
        bookId: 'book-9',
        shelf: 'READ',
        dateUnknown: true,
        seenRead: null,
      });
    });

    it('takes a picked date', async () => {
      const { api, user } = await addRead();
      await user.click(screen.getByRole('button', { name: 'Pick a date' }));
      await user.type(await openDayBox(user, 'Finish date'), '2004-06-01{Enter}');
      await screen.findByRole('status');
      expect(api.variables[names(api).indexOf('AddToShelf')]).toEqual({
        profileId: 'p-2',
        bookId: 'book-9',
        shelf: 'READ',
        dateRead: '2004-06-01',
        seenRead: null,
      });
    });

    it('keeps what was typed on cancel, with focus back on the button', async () => {
      const { api, user } = await addRead();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add book' }));
      expect(field(/^title/i).value).toBe('Zine');
      expect(api.calls).toEqual([]);
    });

    it('puts the last choice first for the next book', async () => {
      const { user } = await addRead();
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await screen.findByRole('status');
      await fill(user, { title: 'Comic', authors: 'Cam' });
      await submit(user);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'A while ago' }));
    });

    it('stops asking when the shelf is changed', async () => {
      const { user } = await addRead();
      await user.selectOptions(screen.getByLabelText('Shelf'), 'Want to read');
      expect(screen.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
    });
  });

  describe('more details', () => {
    const details = () => document.querySelector('details')!;

    it('is closed at first', () => {
      renderAt('/p/p-2/add', {});
      expect(details().open).toBe(false);
    });

    it('sends the subtitle, publisher and description, trimmed, and empties them after the add', async () => {
      const api = renderAt('/p/p-2/add', { AddManualBook: made, AddToShelf: shelved });
      const user = userEvent.setup();
      await fill(user, { title: 'Our Zine', authors: 'Sam' });
      await user.click(screen.getByText('More details'));
      await user.type(field(/^subtitle/i), ' Issue one ');
      await user.type(field(/^publisher/i), 'Home');
      await user.type(field(/^description/i), 'Drawings.');
      await submit(user);
      await screen.findByRole('status');
      expect(api.variables[0]).toEqual({
        input: {
          title: 'Our Zine',
          authors: ['Sam'],
          pages: null,
          releaseYear: null,
          subtitle: 'Issue one',
          publisher: 'Home',
          description: 'Drawings.',
        },
      });
      expect([field(/^subtitle/i).value, field(/^publisher/i).value, field(/^description/i).value]).toEqual([
        '',
        '',
        '',
      ]);
    });

    it.each([
      [/^subtitle/i, 301, 'Subtitle must be at most 300 characters'],
      [/^publisher/i, 201, 'Publisher must be at most 200 characters'],
      [/^description/i, 5001, 'Description must be at most 5000 characters'],
    ])('opens and focuses %s when it is too long, sending nothing', async (label, length, message) => {
      const api = renderAt('/p/p-2/add', {});
      const user = userEvent.setup();
      await fill(user, { title: 'Our Zine', authors: 'Sam' });
      await user.click(screen.getByText('More details'));
      await user.click(field(label));
      await user.paste('x'.repeat(length));
      await user.click(screen.getByText('More details'));
      details().open = false;
      await submit(user);
      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(details().open).toBe(true);
      expect(document.activeElement).toBe(field(label));
      expect(api.calls).toEqual([]);
    });
  });

  describe('a refused box', () => {
    const refusedAt = async (name: string, value: string) => {
      const api = renderAt('/p/p-2/add', {});
      const user = userEvent.setup();
      await fill(user, { title: 'Zine', authors: 'Cam' });
      await replaceText(user, name, value);
      await submit(user);
      return { api, user };
    };

    it.each(REFUSED_BOXES)('has the message below it and the focus: $name', async ({ name, value, message }) => {
      const { api } = await refusedAt(name, value);
      expectRefusedAt(name, message);
      expect(api.calls).toEqual([]);
    });

    it.each(REFUSED_BOXES)('is scrolled into view with its message: $name', async ({ name, value }) => {
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
      await refusedAt(name, value);
      const shown = scroll.mock.contexts.at(-1) as HTMLElement;
      expect(shown.className).toContain('below-header');
      expect([box(name), screen.getByRole('alert')].map((part) => shown.contains(part))).toEqual([true, true]);
      expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' });
      scroll.mockRestore();
    });

    it.each(REFUSED_BOXES)('takes the focus again on a second press: $name', async ({ name, value, message }) => {
      const { user } = await refusedAt(name, value);
      await submit(user);
      expectRefusedAt(name, message);
    });

    it.each(REFUSED_BOXES)('loses the message once typed in, and nothing moves: $name', async ({ name, value }) => {
      const { user } = await refusedAt(name, value);
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
      await user.keyboard('a');
      expect(screen.queryByRole('alert')).toBeNull();
      expectNoBoxRefused();
      expect(document.activeElement).toBe(box(name));
      expect(scroll).not.toHaveBeenCalled();
      scroll.mockRestore();
    });

    it('keeps the message while another box is typed in', async () => {
      const { user } = await refusedAt('Title', '');
      await user.type(box('Authors, separated by commas'), ' Lee');
      expect(screen.getByRole('alert').textContent).toBe('Give the book a title');
      expect(box('Title').getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(box('Authors, separated by commas'));
    });

    it('gives way to what the server refuses, shown below the button', async () => {
      renderAt('/p/p-2/add', {
        AddManualBook: { errors: [{ message: 'Pages must be 1 to 20000', extensions: { code: 'BAD_USER_INPUT' } }] },
      });
      const user = userEvent.setup();
      await fill(user, { authors: 'Cam', pages: '99999' });
      await submit(user);
      await user.type(box('Title'), 'Zine');
      await submit(user);
      const alert = await screen.findByRole('alert');
      const button = screen.getByRole('button', { name: 'Add book' });
      expect(button.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expectNoBoxRefused();
    });

    it('takes the focus when found wrong after the finish question was answered', async () => {
      const api = renderAt('/p/p-2/add', {});
      const user = userEvent.setup();
      await fill(user, { title: 'Zine', authors: 'Cam' });
      await user.selectOptions(screen.getByLabelText('Shelf'), 'Read');
      await submit(user);
      await user.type(box('Pages (optional)'), '12x');
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      expectRefusedAt('Pages (optional)', 'Pages must be a whole number');
      expect(api.calls).toEqual([]);
    });
  });

  it('is reached from the search page and links back', async () => {
    renderAt('/p/p-2/search', {});
    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'Add it yourself' }));
    expect(await screen.findByRole('heading', { name: 'Add a book yourself' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to search' }).getAttribute('href')).toBe('/p/p-2/search');
    expect(screen.getByRole('link', { name: 'Back to the shelves' }).getAttribute('href')).toBe('/p/p-2');
  });
});
