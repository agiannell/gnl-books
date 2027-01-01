import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({ user: undefined }) }));

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0] = {}, options: { unlocked?: boolean } = {}) => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const session = createParentSession();
  if (options.unlocked) session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={createMemoryRouter(routes[0]!.children!, { initialEntries: [path] })} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
};

const book = {
  __typename: 'Book',
  id: 'b-1',
  sourceId: null,
  title: 'Our Zine',
  subtitle: null,
  authors: ['Sam'],
  pages: 40,
  releaseYear: 2020,
  publisher: null,
  description: null,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
};
const page = {
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: {
        __typename: 'ShelfEntry',
        id: 'e-1',
        shelf: 'TO_READ',
        rating: null,
        review: null,
        dateStarted: null,
        dateRead: null,
        readCount: 0,
        currentPage: null,
        currentPercent: null,
        reads: [],
        book,
      },
    },
  },
};
const emptyShelf = { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf: [] } } };
const never = () => new Promise(() => {});
const failure = { errors: [{ message: 'boom', extensions: { code: 'BAD_USER_INPUT' } }] };

const BOOK = '/p/p-2/book/b-1';
const EDIT = `${BOOK}/edit`;
const SHELVES = ['Back to the shelves', '/p/p-2'] as const;
const TO_BOOK = ['Back to the book', BOOK] as const;
const TO_READERS = ['Back to who’s reading', '/'] as const;

const linksBack = () => screen.getAllByRole('link', { name: /^Back to/ });

// Every way back, with nothing to read, press or type into ahead of it.
const expectFirstOnThePage = (...expected: (readonly [string, string])[]) => {
  const links = linksBack();
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual(expected);
  const inOrder = [...document.querySelectorAll('h1, a, button, input, [role="status"], [role="alert"]')];
  expect(inOrder.slice(0, links.length)).toEqual(links);
  for (const link of links) expect(link.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
};

describe('the way back', () => {
  it('is first on a book’s page', async () => {
    renderAt(BOOK, { BookPage: page });
    await screen.findByRole('heading', { level: 1, name: 'Our Zine' });
    expectFirstOnThePage(SHELVES);
  });

  it('is first on the search page', async () => {
    renderAt('/p/p-2/search', { SearchShelf: emptyShelf });
    await screen.findByRole('heading', { level: 1, name: 'Find a book' });
    expectFirstOnThePage(SHELVES);
  });

  it('is first on the add page, to the search with the same words and then to the shelves', () => {
    renderAt('/p/p-2/add?q=dog');
    expectFirstOnThePage(['Back to search', '/p/p-2/search?q=dog'], SHELVES);
  });

  it('is first on the edit page', async () => {
    renderAt(EDIT, { EditBookPage: page });
    await screen.findByRole('heading', { level: 1, name: 'Edit this book' });
    expectFirstOnThePage(TO_BOOK);
  });

  it('is first on the locked settings page', () => {
    renderAt('/settings');
    screen.getByRole('heading', { level: 1, name: 'Parents only' });
    expectFirstOnThePage(TO_READERS);
  });

  it('is first on the unlocked settings page', () => {
    renderAt('/settings', {}, { unlocked: true });
    screen.getByRole('heading', { level: 1, name: 'Settings' });
    expectFirstOnThePage(TO_READERS);
  });

  it.each([
    ['a book’s page', BOOK, 'BookPage', SHELVES],
    ['the edit page', EDIT, 'EditBookPage', TO_BOOK],
  ])('is on %s while it loads', (_, path, query, expected) => {
    renderAt(path, { [query]: never });
    screen.getByRole('status');
    expectFirstOnThePage(expected);
  });

  it.each([
    ['a book’s page', BOOK, 'BookPage', SHELVES],
    ['the edit page', EDIT, 'EditBookPage', TO_BOOK],
  ])('is on %s when it cannot load', async (_, path, query, expected) => {
    renderAt(path, { [query]: failure });
    await screen.findByRole('alert');
    expectFirstOnThePage(expected);
  });

  it.each([
    ['a book’s page', BOOK, 'BookPage', 'Our Zine'],
    ['the edit page', EDIT, 'EditBookPage', 'Edit this book'],
  ])('keeps focus when %s finishes loading', async (_, path, query, heading) => {
    let answer!: (reply: unknown) => void;
    const reply = new Promise((resolve) => (answer = resolve));
    renderAt(path, { [query]: () => reply });
    const [link] = linksBack();
    link!.focus();
    await act(async () => answer(page));
    await screen.findByRole('heading', { level: 1, name: heading });
    expect(document.activeElement).toBe(link);
  });
});
