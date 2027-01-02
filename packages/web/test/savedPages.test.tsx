import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { UNREACHABLE } from '../src/errors.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const never = () => new Promise(() => {});
const offline = () => {
  throw new TypeError('Failed to fetch');
};
const later = (reply: unknown) => {
  let send = () => {};
  const held = new Promise((resolve) => (send = () => resolve(reply)));
  return { handler: () => held, send: () => act(async () => send()) };
};

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    CurrentReads: { data: { family: { __typename: 'Family', id: 'f-1', profiles: [], currentReads: [] } } },
    RenewParentUnlock: () => ({
      data: {
        renewParentUnlock: {
          __typename: 'ParentUnlock',
          token: 'parent',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      },
    }),
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  const go = (to: string) => act(() => router.navigate(to));
  const sent = (operation: string) => api.calls.filter((call) => call.operationName === operation).length;
  return { api, go, sent, user: userEvent.setup() };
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
const family = { __typename: 'Family', id: 'f-1', today: '2026-12-15' };
const shelves = (id: string, name: string, shelf: unknown[] = [], goal: unknown = null) => ({
  data: { family, profile: { __typename: 'Profile', id, name, emoji: null, color: null, goal, shelf } },
});
const bookPage = (onShelf: unknown) => ({
  data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: onShelf } },
});
const goal = (target: number) => ({ __typename: 'ReadingGoal', year: 2026, target, booksRead: 1 });
const sam = shelves('p-2', 'Sam', [entry], goal(5));
const pat = shelves('p-1', 'Pat', [], goal(9));

const loading = () => screen.queryByText('Loading…');

describe('a reader’s page seen before', () => {
  it('shows at once while it is asked for again', async () => {
    const { go } = renderAt('/p/p-2', { ProfilePage: [sam, never] });
    await screen.findByRole('heading', { name: 'Sam' });
    await go('/elsewhere');
    await go('/p/p-2');
    expect(screen.getByRole('link', { name: 'Dog Man' })).toBeTruthy();
    expect(loading()).toBeNull();
  });

  it('stays, with the error and a way to try again, when the refresh fails', async () => {
    const { go, user } = renderAt('/p/p-2', { ProfilePage: [sam, offline, sam] });
    await screen.findByRole('heading', { name: 'Sam' });
    await go('/elsewhere');
    await go('/p/p-2');
    expect((await screen.findByRole('alert')).textContent).toContain(UNREACHABLE);
    expect(screen.getByRole('link', { name: 'Dog Man' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('does not take focus or announce a goal saved for the reader before', async () => {
    const { go, user } = renderAt('/p/p-1', {
      ProfilePage: [pat, sam, never],
      SetGoal: { data: { setGoal: goal(7) } },
    });
    await screen.findByRole('heading', { name: 'Pat' });
    await go('/p/p-2');
    await user.click(await screen.findByRole('button', { name: 'Change goal' }));
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    await screen.findByText(/Goal saved/);
    await go('/p/p-1');
    expect(screen.getByRole('heading', { name: 'Pat' })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
    expect(screen.queryByText(/Goal saved/)).toBeNull();
  });

  it('does not keep the look form that was open for the reader before', async () => {
    const { go, user } = renderAt('/p/p-1', { ProfilePage: [pat, sam, never] });
    await screen.findByRole('heading', { name: 'Pat' });
    await go('/p/p-2');
    await user.click(await screen.findByRole('button', { name: 'Change my look' }));
    await go('/p/p-1');
    expect(screen.getByRole('heading', { name: 'Pat' })).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Change my look' })).toBeNull();
  });

  it('does not keep the room made on the page of the reader before', async () => {
    const { go } = renderAt('/p/p-1', { ProfilePage: [pat, sam, never] });
    const page = () =>
      screen.getByRole('heading', { name: /^Reading now/ }).closest('section')!.parentElement!.parentElement!;
    await screen.findByRole('heading', { name: 'Pat' });
    await go('/p/p-2');
    await screen.findByRole('heading', { name: 'Sam' });
    page().style.minHeight = '2000px';
    await go('/p/p-1');
    expect(page().style.minHeight).toBe('');
  });
});

describe('a form opened while the reader’s page is asked for again', () => {
  const sam = (emoji: string, color: string, target: number) => ({
    data: {
      family,
      profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji, color, goal: goal(target), shelf: [] },
    },
  });

  async function revisit() {
    const refresh = later(sam('🐸', '#8a4bb0', 44));
    const app = renderAt('/p/p-2', { ProfilePage: [sam('🦊', '#c2571a', 33), refresh.handler] });
    await screen.findByRole('heading', { name: 'Sam' });
    await app.go('/elsewhere');
    await app.go('/p/p-2');
    return { ...app, refresh: refresh.send };
  }

  const target = () => screen.getByLabelText('Books to read in 2026') as HTMLInputElement;
  const preview = () => screen.getByRole('img', { name: /^Preview/ }).getAttribute('aria-label');
  const color = () => screen.getByLabelText('Color') as HTMLSelectElement;

  it('follows the saved goal while the field is untouched', async () => {
    const { user, refresh } = await revisit();
    await user.click(screen.getByRole('button', { name: 'Change goal' }));
    await refresh();
    expect(target().value).toBe('44');
  });

  it('keeps a typed goal when the saved one arrives', async () => {
    const { user, refresh } = await revisit();
    await user.click(screen.getByRole('button', { name: 'Change goal' }));
    await user.clear(target());
    await user.type(target(), '12');
    await refresh();
    expect(target().value).toBe('12');
  });

  it('follows the saved look while nothing is picked', async () => {
    const { user, refresh } = await revisit();
    await user.click(screen.getByRole('button', { name: 'Change my look' }));
    await refresh();
    expect(preview()).toBe('Preview: 🐸');
    expect(color().value).toBe('#8a4bb0');
  });

  it('keeps a picked emoji and color when the saved look arrives', async () => {
    const { user, refresh } = await revisit();
    await user.click(screen.getByRole('button', { name: 'Change my look' }));
    await user.type(screen.getByLabelText('Other emoji'), '🐙');
    await user.selectOptions(color(), 'Blue');
    const picked = color().value;
    await refresh();
    expect(preview()).toBe('Preview: 🐙');
    expect(color().value).toBe(picked);
  });
});

describe('a book page seen before', () => {
  it('shows at once while it is asked for again', async () => {
    const { go } = renderAt('/p/p-2/book/b-1', { BookPage: [bookPage(entry), never] });
    await screen.findByRole('heading', { name: 'Dog Man' });
    await go('/elsewhere');
    await go('/p/p-2/book/b-1');
    expect(screen.getByRole('heading', { name: 'Dog Man' })).toBeTruthy();
    expect(loading()).toBeNull();
  });

  it('stays, with the error and a way to try again, when the refresh fails', async () => {
    const { go } = renderAt('/p/p-2/book/b-1', { BookPage: [bookPage(entry), offline] });
    await screen.findByRole('heading', { name: 'Dog Man' });
    await go('/elsewhere');
    await go('/p/p-2/book/b-1');
    expect((await screen.findByRole('alert')).textContent).toContain(UNREACHABLE);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Dog Man' })).toBeTruthy();
  });

  it('waits for the answer before saying that a book is not on the shelf', async () => {
    const { go } = renderAt('/p/p-2/book/b-9', { BookPage: [bookPage(null), never] });
    await screen.findByRole('heading', { name: 'Book not found' });
    await go('/elsewhere');
    await go('/p/p-2/book/b-9');
    expect(screen.queryByText('Book not found')).toBeNull();
    expect(loading()).toBeTruthy();
  });

  it('keeps a removed book off the shelves when a refresh sent before the removal answers after it', async () => {
    const stale = later(shelves('p-2', 'Sam', [entry]));
    const { go, user } = renderAt('/p/p-2', {
      ProfilePage: [shelves('p-2', 'Sam', [entry]), stale.handler, shelves('p-2', 'Sam')],
      BookPage: bookPage(entry),
      RemoveFromShelf: { data: { removeFromShelf: true } },
    });
    await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
    await screen.findByRole('heading', { name: 'Dog Man' });
    await go('/p/p-2');
    await user.click(screen.getByRole('link', { name: 'Dog Man' }));
    await user.click(await screen.findByRole('button', { name: 'Remove from shelf' }));
    await user.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    await screen.findByRole('heading', { name: 'Sam' });
    await stale.send();
    expect(screen.queryByRole('link', { name: 'Dog Man' })).toBeNull();
  });
});

const reader = (id: string, name: string) => ({
  __typename: 'Profile',
  id,
  name,
  emoji: null,
  color: null,
  isParent: false,
});
const readers = (...list: ReturnType<typeof reader>[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: list } },
});
const everyone = readers(reader('p-1', 'Pat'), reader('p-2', 'Sam'));
const goals = (year: number, target: number) => ({
  data: {
    family: {
      ...family,
      profiles: [
        { __typename: 'Profile', id: 'p-1', name: 'Pat', goal: { ...goal(target), year } },
        { __typename: 'Profile', id: 'p-2', name: 'Sam', goal: null },
      ],
    },
  },
});
const zone = { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } };
const requests = (...emails: string[]) => ({
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      joinRequests: emails.map((email) => ({
        __typename: 'JoinRequest',
        id: email,
        email,
        requestedAt: '2026-12-01T00:00:00Z',
        expiresAt: '2026-12-08T00:00:00Z',
      })),
    },
  },
});
const adults = {
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      adults: [{ __typename: 'Adult', id: 'a-1', email: 'pat@example.com', isYou: true }],
    },
  },
};
const settings = {
  SettingsAdults: adults,
  SettingsProfiles: everyone,
  SettingsGoals: goals(2026, 5),
  SettingsTimezone: zone,
  SettingsJoinRequests: requests('jo@example.com'),
};

const section = (name: string) => within(screen.getByRole('region', { name }));

const SECTIONS: [name: string, operation: keyof typeof settings, shown: () => unknown][] = [
  ['Readers', 'SettingsProfiles', () => section('Readers').getByRole('button', { name: 'Edit Sam' })],
  [
    'Export books',
    'SettingsProfiles',
    () => section('Export books').getByRole('button', { name: 'Download books for Sam' }),
  ],
  ['Reading goals', 'SettingsGoals', () => section('Reading goals').getByLabelText('Books to read in 2026 for Pat')],
  ['Time zone', 'SettingsTimezone', () => section('Time zone').getByText(/^Set to Chicago/)],
  ['Join requests', 'SettingsJoinRequests', () => section('Join requests').getByText('jo@example.com')],
  ['Adults who can sign in', 'SettingsAdults', () => section('Adults who can sign in').getByText('pat@example.com')],
];

describe.each(SECTIONS)('the “%s” settings seen before', (name, operation, shown) => {
  async function revisit(refresh: unknown) {
    const app = renderAt('/settings', { ...settings, [operation]: [settings[operation], refresh] });
    await waitFor(shown);
    await app.go('/elsewhere');
    await app.go('/settings');
    return app;
  }

  it('shows at once while it is asked for again', async () => {
    await revisit(never);
    expect(shown()).toBeTruthy();
    expect(section(name).queryByText('Loading…')).toBeNull();
  });

  it('stays, with the error and a way to try again, when the refresh fails', async () => {
    await revisit(offline);
    await waitFor(() => expect(screen.getAllByRole('alert')[0]!.textContent).toContain(UNREACHABLE));
    expect(screen.getAllByRole('button', { name: 'Try again' })[0]).toBeTruthy();
    expect(shown()).toBeTruthy();
  });
});

describe('a change made while the settings are still being asked for again', () => {
  async function revisitHolding(operation: keyof typeof settings, after: unknown, more: Record<string, unknown>) {
    const stale = later(settings[operation]);
    const app = renderAt('/settings', {
      ...settings,
      ...more,
      [operation]: [settings[operation], stale.handler, after],
    });
    await screen.findByRole('button', { name: 'Download books for Sam' });
    await screen.findByLabelText('Books to read in 2026 for Pat');
    await screen.findByText('jo@example.com');
    await app.go('/elsewhere');
    await app.go('/settings');
    await waitFor(() => expect(app.sent(operation)).toBe(2));
    return { ...app, answerOld: stale.send };
  }

  it('does not bring back a deleted reader', async () => {
    const app = await revisitHolding('SettingsProfiles', readers(reader('p-1', 'Pat')), {
      DeleteProfile: { data: { deleteProfile: true } },
    });
    await app.user.click(screen.getByRole('button', { name: 'Delete Sam' }));
    await app.user.click(screen.getByRole('button', { name: 'Yes, delete Sam' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit Sam' })).toBeNull());
    await app.answerOld();
    await waitFor(() => expect(app.sent('SettingsProfiles')).toBe(3));
    expect(screen.queryByRole('button', { name: 'Edit Sam' })).toBeNull();
  });

  it.each([
    ['Approve', 'Yes, let them in'],
    ['Deny', 'Yes, deny'],
  ])('does not bring back a join request after “%s”', async (answer, yes) => {
    const app = await revisitHolding('SettingsJoinRequests', requests(), {
      [`${answer}JoinRequest`]: { data: { [`${answer.toLowerCase()}JoinRequest`]: true } },
    });
    await app.user.click(screen.getByRole('button', { name: `${answer} jo@example.com` }));
    await app.user.click(screen.getByRole('button', { name: `${yes}: jo@example.com` }));
    await waitFor(() => expect(screen.queryByText('jo@example.com')).toBeNull());
    await app.answerOld();
    await waitFor(() => expect(app.sent('SettingsJoinRequests')).toBe(3));
    expect(screen.queryByText('jo@example.com')).toBeNull();
    expect(screen.getByText('No one is waiting to join.')).toBeTruthy();
  });

  it('keeps what is being typed when the refresh arrives', async () => {
    const app = await revisitHolding('SettingsGoals', goals(2026, 5), {});
    await app.user.click(screen.getByRole('button', { name: 'Add a reader' }));
    await app.user.type(screen.getByLabelText('Name'), 'Robin');
    await app.user.type(screen.getByLabelText('Books to read in 2026 for Pat'), '0');
    await app.answerOld();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Robin');
    expect((screen.getByLabelText('Books to read in 2026 for Pat') as HTMLInputElement).value).toBe('50');
  });
});

describe('the goals of a year not seen before', () => {
  it('shows no other year’s numbers while they are on their way', async () => {
    const { user } = renderAt('/settings', { ...settings, SettingsGoals: [goals(2026, 5), never] });
    await screen.findByLabelText('Books to read in 2026 for Pat');
    await user.click(screen.getByRole('button', { name: 'Earlier year' }));
    expect(section('Reading goals').queryByRole('listitem')).toBeNull();
    expect(section('Reading goals').getByText('Loading…')).toBeTruthy();
  });
});
