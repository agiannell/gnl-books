import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';
import { noProgress } from './noProgress.ts';
import { box, expectNoBoxRefused, expectRefusedAt, REFUSED_BOXES, replaceText } from './refusedBoxes.ts';

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return Object.assign(api, { router, user: userEvent.setup() });
};

const zine = {
  __typename: 'Book',
  id: 'b-1',
  sourceId: null as string | null,
  title: 'Our Zine',
  subtitle: 'Issue one' as string | null,
  authors: ['Sam', 'Ann'],
  pages: 40 as number | null,
  releaseYear: 2020 as number | null,
  publisher: 'Home' as string | null,
  description: 'Drawings.' as string | null,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
};
type Book = typeof zine;

const entry = (book: Book, id = 'e-1') => ({
  __typename: 'ShelfEntry',
  id,
  shelf: 'CURRENTLY_READING',
  rating: null,
  review: null,
  dateAdded: '2026-12-01',
  dateStarted: null,
  dateRead: null,
  readCount: 0,
  currentPage: 30,
  currentPercent: null,
  reads: [],
  book,
});

const shelfOf = (book: Book, profileId = 'p-2', name = 'Sam') => ({
  data: {
    family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
    profile: {
      __typename: 'Profile',
      id: profileId,
      name,
      emoji: null,
      color: null,
      goal: null,
      shelf: [entry(book, `e-${profileId}`)],
    },
  },
});

const pageOf = (book: Book, profileId = 'p-2', name = 'Sam') => ({
  data: { profile: { __typename: 'Profile', id: profileId, name, entry: entry(book, `e-${profileId}`) } },
});

const { coverUrl: _coverUrl, seriesName: _seriesName, seriesPosition: _seriesPosition, ...edited } = zine;
const saved = (over: Partial<Book> = {}) => ({ data: { editManualBook: { ...edited, ...over } } });
const never = () => new Promise(() => {});
const refusal = (message: string, code: string) => ({ errors: [{ message, extensions: { code } }] });

const BOOK_PATH = '/p/p-2/book/b-1';
const EDIT_PATH = `${BOOK_PATH}/edit`;
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const formShown = () => screen.findByRole('button', { name: 'Save changes' });
const save = async (user: ReturnType<typeof userEvent.setup>) => user.click(await formShown());
const retype = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, text: string) => {
  await user.clear(field(label));
  if (text) await user.type(field(label), text);
};

describe('the book page of a book added by hand', () => {
  it('leads to the form for editing it', async () => {
    const { user, router } = renderAt(BOOK_PATH, { BookPage: pageOf(zine), EditBookPage: pageOf(zine) });
    await user.click(await screen.findByRole('link', { name: 'Edit this book' }));
    expect(router.state.location.pathname).toBe(EDIT_PATH);
    expect(await screen.findByRole('heading', { name: 'Edit this book' })).toBeTruthy();
  });

  it('offers no editing for a book from the catalog', async () => {
    renderAt(BOOK_PATH, { BookPage: pageOf({ ...zine, sourceId: 's-1' }) });
    await screen.findByRole('heading', { name: 'Our Zine' });
    expect(screen.queryByRole('link', { name: 'Edit this book' })).toBeNull();
  });

  it('shows the subtitle', async () => {
    renderAt(BOOK_PATH, { BookPage: pageOf(zine) });
    expect(await screen.findByText('Issue one')).toBeTruthy();
  });
});

describe('EditBookPage', () => {
  it('opens with the book filled in, its details in view, and no shelf to pick', async () => {
    renderAt(EDIT_PATH, { EditBookPage: pageOf(zine) });
    await formShown();
    const labels = [/^title/i, /^authors/i, /^pages/i, /^year/i, /^subtitle/i, /^publisher/i, /^description/i];
    expect(labels.map((label) => field(label).value)).toEqual([
      'Our Zine',
      'Sam, Ann',
      '40',
      '2020',
      'Issue one',
      'Home',
      'Drawings.',
    ]);
    expect(document.querySelector('details')!.open).toBe(true);
    expect(screen.queryByLabelText('Shelf')).toBeNull();
  });

  it('shows the whole description box to someone who tabs to it', async () => {
    const api = renderAt(EDIT_PATH, { EditBookPage: pageOf(zine) });
    await formShown();
    field(/^publisher/i).focus();
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    await api.user.tab();
    expect(scroll.mock.contexts).toEqual([field(/^description/i)]);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    scroll.mockRestore();
  });

  it('keeps "More details" closed for a book that has none', async () => {
    renderAt(EDIT_PATH, { EditBookPage: pageOf({ ...zine, subtitle: null, publisher: null, description: null }) });
    await formShown();
    expect(document.querySelector('details')!.open).toBe(false);
  });

  it('sends what is left in the form, so that an emptied field is not sent', async () => {
    const api = renderAt(EDIT_PATH, { EditBookPage: pageOf(zine), EditManualBook: saved(), BookPage: pageOf(zine) });
    await formShown();
    for (const label of [/^pages/i, /^year/i, /^subtitle/i, /^publisher/i, /^description/i])
      await retype(api.user, label, '  ');
    await retype(api.user, /^title/i, 'Our Magazine');
    await retype(api.user, /^authors/i, 'Bo');
    await save(api.user);
    await waitFor(() => expect(api.router.state.location.pathname).toBe(BOOK_PATH));
    const sent = api.calls.findIndex((call) => call.operationName === 'EditManualBook');
    expect(api.variables[sent]).toEqual({
      bookId: 'b-1',
      input: { title: 'Our Magazine', authors: ['Bo'], pages: null, releaseYear: null },
    });
  });

  it('shows the new details on the book page and on every shelf already loaded, before they are asked for again', async () => {
    const renamed = { title: 'Our Magazine', pages: 12 };
    const api = renderAt('/p/p-1', {
      ProfilePage: [shelfOf(zine, 'p-1', 'Ann'), shelfOf(zine), never],
      BookPage: [pageOf(zine), never],
      EditBookPage: pageOf(zine),
      EditManualBook: saved(renamed),
    });
    await screen.findByRole('link', { name: 'Our Zine' });
    await act(() => api.router.navigate('/p/p-2'));
    await api.user.click(await screen.findByRole('link', { name: 'Our Zine' }));
    await api.user.click(await screen.findByRole('link', { name: 'Edit this book' }));
    await formShown();
    await retype(api.user, /^title/i, renamed.title);
    await save(api.user);

    expect(await screen.findByRole('heading', { name: 'Our Magazine' })).toBeTruthy();
    for (const profileId of ['p-2', 'p-1']) {
      await act(() => api.router.navigate(`/p/${profileId}`));
      expect(screen.getByRole('link', { name: 'Our Magazine' })).toBeTruthy();
      expect(screen.getByText('Page 30 of 12 (100%)')).toBeTruthy();
    }
  });

  it('goes back to the book page it came from, so the next Back leaves the book', async () => {
    const api = renderAt('/p/p-2', {
      ProfilePage: shelfOf(zine),
      BookPage: pageOf(zine),
      EditBookPage: pageOf(zine),
      EditManualBook: saved(),
    });
    await api.user.click(await screen.findByRole('link', { name: 'Our Zine' }));
    await api.user.click(await screen.findByRole('link', { name: 'Edit this book' }));
    await save(api.user);
    await waitFor(() => expect(api.router.state.location.pathname).toBe(BOOK_PATH));
    await act(() => api.router.navigate(-1));
    expect(api.router.state.location.pathname).toBe('/p/p-2');
  });

  it('leaves whoever has moved on while it was saving where they are', async () => {
    let answer: (reply: unknown) => void = () => {};
    const api = renderAt(EDIT_PATH, {
      EditBookPage: pageOf(zine),
      EditManualBook: () => new Promise((resolve) => (answer = resolve)),
      ProfilePage: shelfOf(zine),
    });
    await save(api.user);
    await act(() => api.router.navigate('/p/p-2'));
    await act(async () => answer(saved()));
    expect(api.router.state.location.pathname).toBe('/p/p-2');
  });

  it('shows no form until the API has answered, even when it was open before', async () => {
    const api = renderAt(EDIT_PATH, { BookPage: pageOf(zine), EditBookPage: [pageOf(zine), never] });
    await formShown();
    await api.user.click(screen.getByRole('link', { name: 'Back to the book' }));
    await api.user.click(await screen.findByRole('link', { name: 'Edit this book' }));
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('shows the failure and no form when the book cannot be loaded, and tries again', async () => {
    const api = renderAt(EDIT_PATH, { EditBookPage: [refusal('boom', 'BAD_USER_INPUT'), pageOf(zine)] });
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
    expect(screen.queryByRole('textbox')).toBeNull();
    await api.user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await formShown()).toBeTruthy();
  });

  it.each([
    ['a book from the catalog', EDIT_PATH, pageOf({ ...zine, sourceId: 's-1' })],
    [
      'an id that is not on the shelves',
      '/p/p-2/book/other/edit',
      { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: null } } },
    ],
  ])('says it cannot find %s', async (_name, path, answer) => {
    renderAt(path, { EditBookPage: answer });
    expect(await screen.findByRole('heading', { name: 'Book not found' })).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows the not-found page for a profile that is not in the family', async () => {
    renderAt(EDIT_PATH, { EditBookPage: { data: { profile: null } } });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('refuses a form without a title, sending nothing', async () => {
    const api = renderAt(EDIT_PATH, { EditBookPage: pageOf(zine) });
    await formShown();
    await retype(api.user, /^title/i, '');
    await save(api.user);
    expect(screen.getByRole('alert').textContent).toBe('Give the book a title');
    expect(api.calls).toHaveLength(1);
  });

  describe('a refused box', () => {
    const refusedAt = async (name: string, value: string) => {
      const api = renderAt(EDIT_PATH, { EditBookPage: pageOf(zine) });
      await formShown();
      await replaceText(api.user, name, value);
      await save(api.user);
      return api;
    };

    it.each(REFUSED_BOXES)('has the message below it and the focus: $name', async ({ name, value, message }) => {
      const api = await refusedAt(name, value);
      expectRefusedAt(name, message);
      expect(api.calls).toHaveLength(1);
    });

    it.each(REFUSED_BOXES)('takes the focus again on a second press: $name', async ({ name, value, message }) => {
      const api = await refusedAt(name, value);
      await save(api.user);
      expectRefusedAt(name, message);
    });

    it.each(REFUSED_BOXES)('loses the message once typed in: $name', async ({ name, value }) => {
      const api = await refusedAt(name, value);
      await api.user.keyboard('a');
      expect(screen.queryByRole('alert')).toBeNull();
      expectNoBoxRefused();
      expect(document.activeElement).toBe(box(name));
    });

    it('gives way to what the server refuses, shown below the button', async () => {
      const api = renderAt(EDIT_PATH, {
        EditBookPage: pageOf(zine),
        EditManualBook: refusal('Book not found', 'NOT_FOUND'),
      });
      await formShown();
      await replaceText(api.user, 'Title', '');
      await save(api.user);
      await api.user.type(box('Title'), 'Mine');
      await save(api.user);
      const alert = await screen.findByRole('alert');
      const button = screen.getByRole('button', { name: 'Save changes' });
      expect(button.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expectNoBoxRefused();
    });
  });

  it('keeps what was typed and says why when the API refuses it', async () => {
    const api = renderAt(EDIT_PATH, {
      EditBookPage: pageOf(zine),
      EditManualBook: refusal('Book not found', 'NOT_FOUND'),
    });
    await formShown();
    await retype(api.user, /^title/i, 'Mine');
    await save(api.user);
    expect((await screen.findByRole('alert')).textContent).toBe('Book not found');
    expect(field(/^title/i).value).toBe('Mine');
    expect(api.router.state.location.pathname).toBe(EDIT_PATH);
  });
});
