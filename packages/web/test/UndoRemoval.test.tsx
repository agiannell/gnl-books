import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { noteChange } from '../src/changes.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const future = () => Date.now() + 600_000;
const renewed = {
  data: {
    renewParentUnlock: { __typename: 'ParentUnlock', token: 'parent', expiresAt: new Date(future()).toISOString() },
  },
};

const book = {
  __typename: 'Book',
  id: 'b-1',
  sourceId: 's-1',
  title: 'Dog Man',
  subtitle: null,
  authors: ['Dav Pilkey'],
  pages: 240,
  releaseYear: 2016,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
  description: null,
};
const entry = {
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'TO_READ',
  rating: null,
  review: null,
  dateStarted: null,
  dateAdded: '2026-01-01',
  dateRead: null,
  readCount: 0,
  reads: [],
  currentPage: null,
  currentPercent: null,
  book,
};
const shelves = (shelf: unknown[], booksRead = 0) => ({
  data: {
    family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      emoji: null,
      color: null,
      goal: { __typename: 'ReadingGoal', year: 2026, target: 10, booksRead },
      shelf,
    },
  },
});
const bookPage = { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry } } };
const reading = (...readers: string[]) => ({
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      profiles: [{ __typename: 'Profile', id: 'p-3', name: 'Robin', emoji: null, color: null }],
      currentReads: readers.map((profileId) => ({
        __typename: 'CurrentRead',
        profileId,
        book: { __typename: 'Book', id: 'b-9', title: 'Cat Kid', authors: [], coverUrl: null },
      })),
    },
  },
});
const putBack = (shelf = 'TO_READ') => ({ data: { undoRemoval: { __typename: 'ShelfEntry', id: 'e-1', shelf } } });
const refusal = (message: string) => ({ errors: [{ message, extensions: { code: 'CONFLICT' } }] });

async function removeBook(handlers: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    RenewParentUnlock: renewed,
    BookPage: bookPage,
    ProfilePage: shelves([]),
    CurrentReads: reading(),
    RemoveFromShelf: { data: { removeFromShelf: true } },
    UndoRemoval: putBack(),
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: future() });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/p/p-2/book/b-1'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Remove from shelf' }));
  await user.click(screen.getByRole('button', { name: 'Yes, remove it' }));
  await screen.findByRole('heading', { name: 'Sam' });
  const sent = (operation: string) =>
    api.calls.flatMap((call, i) => (call.operationName === operation ? [api.variables[i]] : []));
  return { api, client, router, session, user, sent };
}

const undoButton = () => screen.queryByRole('button', { name: 'Undo' });
const press = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'Undo' }));

describe('the shelves after a removal', () => {
  it('say what was removed, with an Undo', async () => {
    await removeBook();
    const words = await screen.findByText('Removed “Dog Man”');
    expect(words.getAttribute('role')).toBe('status');
    expect(undoButton()).toBeTruthy();
  });

  it('send the reader, the book and the entry, even once locked', async () => {
    const { session, user, sent } = await removeBook();
    act(() => session.set(null));
    await press(user);
    await screen.findByText('Put back on Want to read');
    expect(sent('UndoRemoval')).toEqual([{ profileId: 'p-2', bookId: 'b-1', shelfEntryId: 'e-1' }]);
  });

  it('say where the book is put back, and keep the focus by the words', async () => {
    const { user } = await removeBook({ UndoRemoval: putBack('READ') });
    await press(user);
    const words = await screen.findByText('Put back on Read');
    await waitFor(() => expect(undoButton()).toBeNull());
    expect(document.activeElement).toBe(words.parentElement);
  });

  it('bring back the book, the goal and what the family is reading', async () => {
    const { user } = await removeBook({
      ProfilePage: [shelves([], 0), shelves([entry], 1)],
      CurrentReads: [reading(), reading('p-3')],
    });
    await screen.findByText('2026 goal: 0 of 10 books');
    await press(user);
    expect(await screen.findByRole('link', { name: 'Dog Man' })).toBeTruthy();
    expect(await screen.findByText('2026 goal: 1 of 10 books')).toBeTruthy();
    expect(await screen.findByText('Robin is reading this')).toBeTruthy();
  });

  it('keep the line as tall as it was, as the new words can be shorter', async () => {
    const { user } = await removeBook();
    const line = (await screen.findByText('Removed “Dog Man”')).parentElement!;
    line.getBoundingClientRect = () => ({ height: 72.5, top: 0 }) as DOMRect;
    await press(user);
    await screen.findByText('Put back on Want to read');
    expect(line.style.minHeight).toBe('72.5px');
  });

  it('give the API’s reason and drop the button when the book cannot be put back', async () => {
    const { user } = await removeBook({ UndoRemoval: refusal('This book can no longer be put back') });
    await press(user);
    expect((await screen.findByRole('alert')).textContent).toBe('This book can no longer be put back');
    expect(undoButton()).toBeNull();
    expect(screen.getByText('Removed “Dog Man”')).toBeTruthy();
  });

  it('keep the button after a dropped connection, so that it can be pressed again', async () => {
    const dropped = () => {
      throw new TypeError('offline');
    };
    const { user } = await removeBook({ UndoRemoval: [dropped, putBack()] });
    await press(user);
    await screen.findByRole('alert');
    await press(user);
    await screen.findByText('Put back on Want to read');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keep the Undo through another change', async () => {
    const { client } = await removeBook();
    await screen.findByRole('button', { name: 'Undo' });
    act(() => void noteChange(client));
    expect(undoButton()).toBeTruthy();
  });

  it('lead to the book’s page again, with no “Book not found” on the way', async () => {
    const { router, user } = await removeBook({ ProfilePage: [shelves([]), shelves([entry])] });
    await press(user);
    await screen.findByRole('link', { name: 'Dog Man' });
    const seen: string[] = [];
    const watcher = new MutationObserver(() => {
      if (screen.queryByText('Book not found')) seen.push('Book not found');
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    await act(() => router.navigate('/p/p-2/book/b-1'));
    expect(await screen.findByRole('heading', { name: 'Dog Man' })).toBeTruthy();
    watcher.disconnect();
    expect(seen).toEqual([]);
  });

  it('say nothing of it once another page has been opened', async () => {
    const { router, user } = await removeBook();
    await screen.findByText('Removed “Dog Man”');
    await user.click(screen.getByRole('link', { name: 'Find a book' }));
    await screen.findByRole('heading', { name: 'Find a book' });
    await act(() => router.navigate(-1));
    await screen.findByRole('heading', { name: 'Sam' });
    expect(screen.queryByText('Removed “Dog Man”')).toBeNull();
  });
});
