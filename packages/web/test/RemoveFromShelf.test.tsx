import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const future = () => Date.now() + 600_000;
const renewed = () => ({
  data: {
    renewParentUnlock: { __typename: 'ParentUnlock', token: 'parent', expiresAt: new Date(future()).toISOString() },
  },
});

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0], options: { unlocked?: boolean } = {}) => {
  const requests: { operation: string; parentToken: string | null }[] = [];
  const api = fakeApi({ RenewParentUnlock: renewed, ...handlers });
  const session = createParentSession();
  if (options.unlocked) session.set({ token: 'parent', expiresAt: future() });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: ((url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { operationName: string };
      requests.push({ operation: body.operationName, parentToken: new Headers(init?.headers).get('x-parent-token') });
      return api.fetch(url as string, init);
    }) as typeof fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { api, session, requests, router };
};

const book = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});
const entry = (id = 'e-1', over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id,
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
  book: book(),
  ...over,
});
const profile = (shelf: unknown[]) => ({
  data: {
    family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
    profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: null, color: null, goal: null, shelf },
  },
});
const bookPage = (onShelf: ReturnType<typeof entry> | null) => ({
  data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: onShelf } },
});
const removed = { data: { removeFromShelf: true } };
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const unlockReply = {
  data: { unlockParent: { __typename: 'ParentUnlock', token: 'parent', expiresAt: new Date(future()).toISOString() } },
};
const PATH = '/p/p-2/book/b-1';

const card = async () => within(await screen.findByRole('region', { name: 'Remove from shelf' }));
const lockedLine = async () => (await screen.findByText(/To take this book off the shelf/)).closest('p')!;
const settingsLink = async () => within(await lockedLine()).getByRole('link', { name: 'Settings' });
const operations = (r: ReturnType<typeof renderAt>) =>
  r.api.calls.map((c) => c.operationName).filter((n) => n !== 'RenewParentUnlock');

describe('removing a book from a shelf', () => {
  describe('while the app is locked', () => {
    it('is one line that links to Settings, with no panel, button or PIN box', async () => {
      renderAt(PATH, { BookPage: bookPage(entry()) });
      expect((await lockedLine()).textContent).toBe(
        'To take this book off the shelf, a parent unlocks Settings first, then comes back here.',
      );
      expect((await settingsLink()).getAttribute('href')).toBe('/settings');
      expect(screen.queryByRole('region', { name: 'Remove from shelf' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Remove from shelf' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove from shelf' })).toBeNull();
      expect(screen.queryByLabelText('Parent PIN')).toBeNull();
    });

    it('leaves the focus alone when the page opens', async () => {
      renderAt(PATH, { BookPage: bookPage(entry()) });
      expect(document.activeElement).not.toBe(await settingsLink());
    });

    it('lets a parent unlock in Settings and come back to remove the book', async () => {
      const r = renderAt(PATH, { BookPage: bookPage(entry()), UnlockParent: unlockReply });
      const user = userEvent.setup();
      await user.click(await settingsLink());
      await user.type(await screen.findByLabelText('Parent PIN'), '1234');
      await user.click(screen.getByRole('button', { name: 'Unlock' }));
      await waitFor(() => expect(screen.queryByLabelText('Parent PIN')).toBeNull());

      await act(() => r.router.navigate(-1));
      expect(await (await card()).findByRole('button', { name: 'Remove from shelf' })).toBeTruthy();
    });
  });

  describe('once unlocked', () => {
    it('is a panel that says what goes with the book, and has no line about unlocking', async () => {
      renderAt(PATH, { BookPage: bookPage(entry()) }, { unlocked: true });
      const c = await card();
      expect(c.getByRole('heading', { name: 'Remove from shelf' })).toBeTruthy();
      expect(c.getByText(/with its rating, review and reading history/)).toBeTruthy();
      expect(c.getByRole('button', { name: 'Remove from shelf' })).toBeTruthy();
      expect(screen.queryByText(/To take this book off the shelf/)).toBeNull();
    });

    it('asks before it removes anything, naming the book and the reader, and sends nothing yet', async () => {
      const r = renderAt(PATH, { BookPage: bookPage(entry()) }, { unlocked: true });
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      expect(c.getByRole('group', { name: 'Remove “Dog Man” from Sam’s shelf?' })).toBeTruthy();
      expect(operations(r)).toEqual(['BookPage']);
    });

    const warning =
      'Take this book off Sam’s shelf, with its rating, review and reading history. You can undo this right afterward, but not later.';

    it('warns above the button, before anything is pressed, that it can only be undone right afterward', async () => {
      renderAt(PATH, { BookPage: bookPage(entry()) }, { unlocked: true });
      expect((await card()).getByText(warning)).toBeTruthy();
    });

    it('describes the question with that warning, for a screen reader', async () => {
      const { c, opener, user } = await openUnlocked();
      await user.click(opener);
      const question = c.getByRole('group', { name: /^Remove “Dog Man”/ });
      expect(document.getElementById(question.getAttribute('aria-describedby')!)?.textContent).toBe(warning);
    });

    it('leaves the book alone when the parent keeps it', async () => {
      const r = renderAt(PATH, { BookPage: bookPage(entry()) }, { unlocked: true });
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Keep it' }));
      expect(c.queryByRole('group', { name: /^Remove / })).toBeNull();
      expect(c.getByRole('button', { name: 'Remove from shelf' })).toBeTruthy();
      expect(operations(r)).toEqual(['BookPage']);
    });

    const openUnlocked = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const r = renderAt(PATH, { BookPage: bookPage(entry()), ...handlers }, { unlocked: true });
      const c = await card();
      const opener = await c.findByRole('button', { name: 'Remove from shelf' });
      return { r, c, opener, user: userEvent.setup() };
    };

    it('only opens and closes the question on a double click', async () => {
      const { r, c, opener, user } = await openUnlocked();
      await user.dblClick(opener);
      expect(c.queryByRole('button', { name: 'Yes, remove it' })).toBeNull();
      expect(opener.getAttribute('aria-expanded')).toBe('false');
      expect(operations(r)).toEqual(['BookPage']);
    });

    it('answers nothing on a second Enter', async () => {
      const { r, c, opener, user } = await openUnlocked();
      opener.focus();
      await user.keyboard('{Enter}{Enter}');
      expect(document.activeElement).toBe(c.getByRole('group', { name: /^Remove / }));
      expect(operations(r)).toEqual(['BookPage']);
    });

    it('gives the focus back to the button on “Keep it”', async () => {
      const { c, opener, user } = await openUnlocked();
      await user.click(opener);
      await user.click(c.getByRole('button', { name: 'Keep it' }));
      expect(document.activeElement).toBe(opener);
    });

    it('removes that entry with the parent token, and goes back to the reader’s shelves without the book', async () => {
      const r = renderAt(
        PATH,
        { BookPage: bookPage(entry()), ProfilePage: profile([]), RemoveFromShelf: removed },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      expect(await screen.findByRole('heading', { name: 'Sam' })).toBeTruthy();
      expect(r.router.state.location.pathname).toBe('/p/p-2');
      expect(screen.queryByRole('link', { name: 'Dog Man' })).toBeNull();
      const call = r.api.calls.findIndex((x) => x.operationName === 'RemoveFromShelf');
      expect(r.api.variables[call]).toEqual({ shelfEntryId: 'e-1' });
      expect(r.requests.find((x) => x.operation === 'RemoveFromShelf')!.parentToken).toBe('parent');
    });

    it('removes any book on the shelf, not only the first', async () => {
      const r = renderAt(
        '/p/p-2/book/b-2',
        {
          BookPage: bookPage(entry('e-2', { book: book({ id: 'b-2', title: 'Cat Kid' }) })),
          ProfilePage: profile([entry('e-1')]),
          RemoveFromShelf: removed,
        },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      await screen.findByRole('heading', { name: 'Sam' });
      expect(r.api.variables[r.api.calls.findIndex((x) => x.operationName === 'RemoveFromShelf')]).toEqual({
        shelfEntryId: 'e-2',
      });
      expect(await screen.findByRole('link', { name: 'Dog Man' })).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'Cat Kid' })).toBeNull();
    });

    it('does not show the removed book on the shelves while they load again', async () => {
      // The shelves are cached with the book on them. If they were shown as they were, the book would
      // appear for a moment after it was removed.
      let release: (value: unknown) => void = () => {};
      const held = new Promise((resolve) => (release = resolve));
      renderAt(
        '/p/p-2',
        { ProfilePage: [profile([entry()]), () => held], BookPage: bookPage(entry()), RemoveFromShelf: removed },
        { unlocked: true },
      );
      const user = userEvent.setup();
      await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      // The shelves are asked for again and the reply is held back: the book must not be there meanwhile.
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Remove from shelf' })).toBeNull());
      expect(screen.queryByRole('link', { name: 'Dog Man' })).toBeNull();
      expect(screen.queryByText('Book not found')).toBeNull();
      release(profile([]));
      expect(await screen.findByText('Reading now (0)')).toBeTruthy();
    });

    it('does not flash "Book not found" on the way out', async () => {
      renderAt(
        PATH,
        { BookPage: bookPage(entry()), ProfilePage: profile([]), RemoveFromShelf: removed },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      const seen: string[] = [];
      const watcher = new MutationObserver(() => {
        if (screen.queryByText('Book not found')) seen.push('Book not found');
      });
      watcher.observe(document.body, { childList: true, subtree: true });
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      await screen.findByRole('heading', { name: 'Sam' });
      watcher.disconnect();
      expect(seen).toEqual([]);
    });

    it('does not ask for the book again on the way out', async () => {
      const r = renderAt(
        PATH,
        { BookPage: [bookPage(entry()), bookPage(null)], ProfilePage: profile([]), RemoveFromShelf: removed },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      await screen.findByRole('heading', { name: 'Sam' });
      expect(operations(r).filter((name) => name === 'BookPage')).toHaveLength(1);
    });

    it('asks about the book afresh when its page is opened again, and does not show the saved absence', async () => {
      let answer: (value: unknown) => void = () => {};
      const held = () => new Promise((resolve) => (answer = resolve));
      const r = renderAt(
        PATH,
        { BookPage: [bookPage(entry()), held], ProfilePage: profile([]), RemoveFromShelf: removed },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      await screen.findByRole('heading', { name: 'Sam' });
      await act(() => r.router.navigate(PATH));
      expect(screen.queryByText('Book not found')).toBeNull();
      expect(screen.getByText('Loading…')).toBeTruthy();
      await act(async () => answer(bookPage(entry())));
      expect(await screen.findByRole('heading', { name: 'Dog Man' })).toBeTruthy();
    });

    it('shows the API’s reason and stays on the book, with the question still open to try again', async () => {
      const r = renderAt(
        PATH,
        {
          BookPage: bookPage(entry()),
          ProfilePage: profile([]),
          RemoveFromShelf: [failure('Shelf entry not found'), removed],
        },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      expect((await c.findByRole('alert')).textContent).toBe('Shelf entry not found');
      expect(r.router.state.location.pathname).toBe(PATH);
      expect(c.getByRole('button', { name: 'Yes, remove it' })).toBeTruthy();
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      expect(await screen.findByRole('heading', { name: 'Sam' })).toBeTruthy();
    });

    it('waits for the answer: both buttons are off while the request is out', async () => {
      let release: (value: unknown) => void = () => {};
      const held = new Promise((resolve) => (release = resolve));
      const r = renderAt(
        PATH,
        { BookPage: bookPage(entry()), ProfilePage: profile([]), RemoveFromShelf: () => held },
        { unlocked: true },
      );
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      const off = (name: string) => c.getByRole('button', { name }).getAttribute('aria-disabled') === 'true';
      await waitFor(() => expect(off('Yes, remove it')).toBe(true));
      expect(off('Keep it')).toBe(true);
      expect(off('Remove from shelf')).toBe(true);
      await user.click(c.getByRole('button', { name: 'Remove from shelf' }));
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      expect(r.api.calls.filter((x) => x.operationName === 'RemoveFromShelf')).toHaveLength(1);
      release(removed);
      await screen.findByRole('heading', { name: 'Sam' });
    });

    it('forgets the question if the unlock runs out, so it is not waiting after the PIN is entered again', async () => {
      const r = renderAt(PATH, { BookPage: bookPage(entry()) }, { unlocked: true });
      const user = userEvent.setup();
      const c = await card();
      await user.click(await c.findByRole('button', { name: 'Remove from shelf' }));
      expect(c.getByRole('group', { name: /^Remove / })).toBeTruthy();
      act(() => r.session.set(null));
      expect(await settingsLink()).toBeTruthy();
      expect(screen.queryByRole('group', { name: /^Remove / })).toBeNull();
      act(() => r.session.set({ token: 'parent', expiresAt: future() }));
      expect(await (await card()).findByRole('button', { name: 'Remove from shelf' })).toBeTruthy();
      expect(screen.queryByRole('group', { name: /^Remove / })).toBeNull();
    });

    it('moves the focus to the Settings link, without scrolling, if the unlock runs out while it is in the panel', async () => {
      const { r, opener, user } = await openUnlocked();
      await user.click(opener);
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      act(() => r.session.set(null));
      const link = await settingsLink();
      expect(document.activeElement).toBe(link);
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
      focus.mockRestore();
    });

    it('leaves the focus where it is if the unlock runs out while it is outside the panel', async () => {
      const { r } = await openUnlocked();
      const elsewhere = screen.getByRole('link', { name: 'Back to the shelves' });
      elsewhere.focus();
      act(() => r.session.set(null));
      await lockedLine();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('does not take the focus if the unlock runs out while nothing has it', async () => {
      const { r } = await openUnlocked();
      (document.activeElement as HTMLElement).blur();
      act(() => r.session.set(null));
      await lockedLine();
      expect(document.activeElement).toBe(document.body);
    });

    const refusedAsUnlockRanOut = async () => {
      let answer: (value: unknown) => void = () => {};
      const held = new Promise((resolve) => (answer = resolve));
      const { r, c, opener, user } = await openUnlocked({ RemoveFromShelf: () => held });
      await user.click(opener);
      await user.click(c.getByRole('button', { name: 'Yes, remove it' }));
      const refuse = () => act(async () => answer(failure('Not authorized', 'FORBIDDEN')));
      const lock = () => act(() => r.session.set(null));
      return { refuse, lock };
    };

    it('shows the refusal with the line when the unlock ends before the answer', async () => {
      const { refuse, lock } = await refusedAsUnlockRanOut();
      lock();
      await refuse();
      expect((await screen.findByRole('alert')).textContent).toBe('Not authorized');
      expect(document.activeElement).toBe(await settingsLink());
    });

    it('keeps the refusal with the line when the unlock ends after the answer', async () => {
      const { refuse, lock } = await refusedAsUnlockRanOut();
      await refuse();
      await screen.findByRole('alert');
      lock();
      expect(screen.getByRole('alert').textContent).toBe('Not authorized');
      expect(document.activeElement).toBe(await settingsLink());
    });
  });

  it('is on the page for a book on any shelf', async () => {
    renderAt(PATH, { BookPage: bookPage(entry('e-1', { shelf: 'READ', dateRead: '2026-02-14' })) });
    expect(await settingsLink()).toBeTruthy();
  });
});
