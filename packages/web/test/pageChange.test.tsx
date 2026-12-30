import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { forgetShelfChoices } from '../src/shelfChoices.ts';
import { fakeApi } from './fakeApi.ts';

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('react-oidc-context', () => ({ useAuth }));

const signedIn = { isLoading: false, isAuthenticated: true };
const signedOut = { isLoading: false, isAuthenticated: false };

const later = (reply: unknown) => {
  let send = () => {};
  const held = new Promise((resolve) => (send = () => resolve(reply)));
  return { handler: () => held, send: () => act(async () => send()) };
};

const book = {
  __typename: 'Book',
  id: 'b-1',
  title: 'Dog Man',
  subtitle: null,
  authors: ['Dav Pilkey'],
  pages: 240,
  releaseYear: 2016,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
  description: null,
  sourceId: null,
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
const sam = { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: null, color: null };
const family = { __typename: 'Family', id: 'f-1', name: 'The Gnls', today: '2026-12-15', profiles: [sam] };
const shelves = { data: { family, profile: { ...sam, goal: null, shelf: [entry] } } };
const bookPage = { data: { profile: { ...sam, entry } } };

const answers = {
  Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
  Family: { data: { family } },
  CurrentReads: { data: { family: { __typename: 'Family', id: 'f-1', profiles: [], currentReads: [] } } },
  ProfilePage: shelves,
  BookPage: ({ bookId }: Record<string, unknown>) =>
    bookId === 'gone' ? { data: { profile: { ...sam, entry: null } } } : bookPage,
  SearchShelf: { data: { profile: { ...sam, shelf: [] } } },
  RenewParentUnlock: () => ({
    data: {
      renewParentUnlock: {
        __typename: 'ParentUnlock',
        token: 'parent',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    },
  }),
};

function renderAt(path: string, { handlers = {}, unlocked = false } = {}) {
  const api = fakeApi({ ...answers, ...handlers });
  const session = createParentSession();
  if (unlocked) session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return {
    go: (...to: Parameters<typeof router.navigate>) => act(() => router.navigate(...to)),
    back: () => act(() => router.navigate(-1)),
    user: userEvent.setup(),
  };
}

// As the sign-in callback does: the address is replaced, then the app learns who is signed in.
async function finishSigningIn(go: ReturnType<typeof renderAt>['go'], returnTo: string) {
  useAuth.mockReturnValue(signedIn);
  await go(returnTo, { replace: true });
}

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const signOutButton = () => screen.getByRole('button', { name: 'Sign out' });

beforeEach(() => {
  // What index.html holds.
  document.head.innerHTML = '<title>Family Library</title>';
  useAuth.mockReturnValue(signedIn);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  forgetShelfChoices();
  vi.restoreAllMocks();
});

describe('focus on the new page’s heading', () => {
  it('moves there after following a link', async () => {
    const { user } = renderAt('/p/p-2');
    await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
    expect(document.activeElement).toBe(await heading('Dog Man'));
  });

  it('moves there after going back', async () => {
    const { user, back } = renderAt('/p/p-2');
    await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
    await heading('Dog Man');
    await back();
    expect(document.activeElement).toBe(await heading('Sam'));
  });

  // index.css hides the outline of whatever carries this; only a browser can show the outline itself.
  it('hides the ring only until focus leaves the heading', async () => {
    const { go } = renderAt('/nope');
    await go('/p/p-2');
    const arrived = await heading('Sam');
    expect(arrived.hasAttribute('data-no-ring')).toBe(true);
    signOutButton().focus();
    expect(arrived.hasAttribute('data-no-ring')).toBe(false);
  });

  it('waits for a page that shows a spinner first', async () => {
    const reply = later(shelves);
    const { go } = renderAt('/nope', { handlers: { ProfilePage: reply.handler } });
    await go('/p/p-2');
    expect(screen.getByText('Loading…')).toBeTruthy();
    await reply.send();
    expect(document.activeElement).toBe(await heading('Sam'));
  });

  it('moves when the next page uses the same heading', async () => {
    const { go } = renderAt('/nope');
    await go('/p/p-2/search');
    await heading('Find a book');
    signOutButton().focus();
    await go('/p/p-3/search');
    expect(document.activeElement).toBe(await heading('Find a book'));
  });

  it('moves to the shelves’ heading after a book is removed', async () => {
    const { user, go } = renderAt('/nope', {
      unlocked: true,
      handlers: {
        ProfilePage: { data: { family, profile: { ...sam, goal: null, shelf: [] } } },
        RemoveFromShelf: { data: { removeFromShelf: true } },
      },
    });
    await go('/p/p-2/book/b-1');
    await user.click(await screen.findByRole('button', { name: 'Remove from shelf' }));
    await user.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    const shelvesHeading = await heading('Sam');
    await waitFor(() => expect(document.activeElement).toBe(shelvesHeading));
  });

  it('stays put on the first load, spinner and all', async () => {
    renderAt('/p/p-2');
    await heading('Sam');
    expect(document.activeElement).toBe(document.body);
  });

  it('stays put on the first load behind the sign-in check', async () => {
    useAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    const { go } = renderAt('/p/p-2');
    await finishSigningIn(go, '/p/p-2');
    await heading('Sam');
    expect(document.activeElement).toBe(document.body);
  });

  it('stays put when signing in returns to another page', async () => {
    useAuth.mockReturnValue({ isLoading: true, isAuthenticated: false });
    const { go } = renderAt('/');
    await finishSigningIn(go, '/p/p-2');
    await heading('Sam');
    expect(document.activeElement).toBe(document.body);
  });

  it('stays put when the page’s data is refreshed', async () => {
    const refresh = later({ data: { family, profile: { ...sam, name: 'Samuel', goal: null, shelf: [entry] } } });
    const { go } = renderAt('/p/p-2', { handlers: { ProfilePage: [shelves, refresh.handler] } });
    await heading('Sam');
    await go('/nope');
    await go('/p/p-2');
    signOutButton().focus();
    await refresh.send();
    await heading('Samuel');
    expect(document.activeElement).toBe(signOutButton());
  });

  it('is left with a reader who has moved on while the page loaded', async () => {
    const reply = later(shelves);
    const { go } = renderAt('/nope', { handlers: { ProfilePage: reply.handler } });
    await go('/p/p-2');
    signOutButton().focus();
    await reply.send();
    await heading('Sam');
    expect(document.activeElement).toBe(signOutButton());
  });
});

describe('the title', () => {
  it.each([
    ['/', 'Who’s reading?', 'Family Library'],
    ['/p/p-2', 'Sam', 'Sam · Family Library'],
    ['/p/p-2/book/b-1', 'Dog Man', 'Dog Man · Sam · Family Library'],
    ['/p/p-2/book/gone', 'Book not found', 'Book not found · Sam · Family Library'],
    ['/p/p-2/search', 'Find a book', 'Find a book · Sam · Family Library'],
    ['/p/p-2/add', 'Add a book yourself', 'Add a book · Sam · Family Library'],
    ['/settings', 'Parents only', 'Parents only · Family Library'],
    ['/nope', 'Page not found', 'Page not found · Family Library'],
  ])('at %s names the page', async (path, name, title) => {
    renderAt(path);
    await heading(name);
    await waitFor(() => expect(document.title).toBe(title));
  });

  it('names the settings once they are unlocked', async () => {
    renderAt('/settings', { unlocked: true });
    await heading('Settings');
    expect(document.title).toBe('Settings · Family Library');
  });

  it('names the sign-in card', async () => {
    useAuth.mockReturnValue(signedOut);
    renderAt('/p/p-2');
    await heading('Welcome back');
    expect(document.title).toBe('Sign in · Family Library');
  });

  it('is not the last page’s while the next one loads', async () => {
    const { go } = renderAt('/p/p-2', { handlers: { BookPage: () => new Promise(() => {}) } });
    await heading('Sam');
    await go('/p/p-2/book/b-1');
    expect(screen.getByText('Loading…')).toBeTruthy();
    expect(document.title).toBe('Family Library');
  });
});
