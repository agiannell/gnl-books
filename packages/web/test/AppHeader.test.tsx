import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { logoutUrl } from '../src/config.ts';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('react-oidc-context', () => ({ useAuth }));
// The pages are tested on their own; the reader's page is real, so a change of look can be made there.
vi.mock('../src/Home.tsx', () => ({ default: () => <p>picker page</p> }));
vi.mock('../src/BookPage.tsx', () => ({ default: () => <p>book page</p> }));
vi.mock('../src/SearchPage.tsx', () => ({
  default: () => (
    <>
      <p>search page</p>
      <button type="button">in the page</button>
    </>
  ),
}));
vi.mock('../src/ManualAddPage.tsx', () => ({ default: () => <p>add page</p> }));
vi.mock('../src/SettingsPage.tsx', () => ({ default: () => <p>settings page</p> }));
vi.mock('../src/FamilyReading.tsx', () => ({ default: () => null }));

const removeUser = vi.fn();
const assign = vi.fn();

const signedInAs = (email?: string) =>
  useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true, removeUser, user: { profile: { email } } });

beforeEach(() => {
  removeUser.mockReset().mockResolvedValue(undefined);
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, origin: 'https://books.example', assign });
  signedInAs('pat@example.com');
});

const me = (familyId: string | null) => ({ data: { me: { __typename: 'Account', familyId } } });
const reader = (id: string, name: string, emoji: string | null = null) => ({
  __typename: 'Profile',
  id,
  name,
  emoji,
  color: null,
});
const family = {
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      name: 'The Gnls',
      profiles: [reader('p-1', 'Pat'), reader('p-2', 'Sam', '🦊')],
    },
  },
};

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0] = {}) => {
  const api = fakeApi({ Me: me('f-1'), Family: family, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return { api, router, operations: () => api.calls.map((call) => call.operationName) };
};

const switchSam = () => screen.findByRole('link', { name: 'Sam is reading. Switch reader' });
const readerLink = () => screen.queryByRole('link', { name: /is reading/ });
const gear = () => screen.queryByRole('link', { name: 'Settings' });
const signOutButton = () => screen.getByRole('button', { name: 'Sign out' });
const question = () => screen.queryByRole('group', { name: /sign in again/ });

describe('the reader in the header', () => {
  it.each(['/p/p-2/book/b-1', '/p/p-2/search', '/p/p-2/add'])('is shown at %s', async (path) => {
    renderAt(path);
    expect((await switchSam()).textContent).toBe('🦊Sam');
  });

  it.each(['/', '/settings', '/nope'])('is absent at %s', async (path) => {
    const { operations } = renderAt(path);
    await screen.findByRole('link', { name: 'Settings' });
    expect(readerLink()).toBeNull();
    expect(operations()).toEqual(['Me']);
  });

  it('is absent for an unknown reader', async () => {
    const { operations } = renderAt('/p/someone-elses/search');
    await waitFor(() => expect(operations()).toContain('Family'));
    await screen.findByRole('link', { name: 'Settings' });
    expect(readerLink()).toBeNull();
  });

  it('leads to who’s reading', async () => {
    renderAt('/p/p-2/search');
    await userEvent.click(await switchSam());
    expect(screen.getByText('picker page')).toBeTruthy();
    expect(readerLink()).toBeNull();
  });

  it('follows the address to another reader, without asking again', async () => {
    const { router, operations } = renderAt('/p/p-2/search');
    await switchSam();
    await router.navigate('/p/p-1/search');
    expect(await screen.findByRole('link', { name: 'Pat is reading. Switch reader' })).toBeTruthy();
    expect(operations().filter((name) => name === 'Family')).toHaveLength(1);
  });

  it('is left out, and nothing else is, while the family is slow to arrive', async () => {
    const { operations } = renderAt('/p/p-2/search', { Family: () => new Promise(() => {}) });
    await waitFor(() => expect(operations()).toContain('Family'));
    expect(screen.getByText('search page')).toBeTruthy();
    expect(gear()).toBeTruthy();
    expect(signOutButton()).toBeTruthy();
    expect(readerLink()).toBeNull();
  });

  it('is left out, with no error, when the family cannot be loaded', async () => {
    const { operations } = renderAt('/p/p-2/search', {
      Family: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await waitFor(() => expect(operations()).toContain('Family'));
    expect(screen.getByText('search page')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(readerLink()).toBeNull();
  });

  it('is still known after a visit to who’s reading, without asking again', async () => {
    const { router, operations } = renderAt('/p/p-2/search');
    await switchSam();
    await router.navigate('/');
    await screen.findByText('picker page');
    await router.navigate('/p/p-2/search');
    await switchSam();
    // Gives a wrongly sent request time to leave.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(operations().filter((name) => name === 'Family')).toHaveLength(1);
  });

  it('shows a new look at once', async () => {
    renderAt('/p/p-2', {
      ProfilePage: {
        data: {
          family: { __typename: 'Family', id: 'f-1', today: '2026-06-15' },
          profile: { ...reader('p-2', 'Sam', '🦊'), goal: null, shelf: [] },
        },
      },
      UpdateProfileLook: { data: { updateProfileLook: { __typename: 'Profile', id: 'p-2', emoji: '🐢', color: null } } },
    });
    const user = userEvent.setup();
    await switchSam();
    await user.click(await screen.findByRole('button', { name: 'Change my look' }));
    await user.click(screen.getByRole('button', { name: 'Turtle' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await switchSam()).textContent).toBe('🐢Sam'));
  });
});

describe('the gear', () => {
  it('leads to Settings', async () => {
    renderAt('/');
    await userEvent.click(await screen.findByRole('link', { name: 'Settings' }));
    expect(screen.getByText('settings page')).toBeTruthy();
  });

  it('is absent for someone with no family, and no family is asked for', async () => {
    const { operations } = renderAt('/p/p-2/search', { Me: me(null) });
    await waitFor(() => expect(operations()).toContain('Me'));
    // Gives a wrongly sent request time to leave.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(gear()).toBeNull();
    expect(operations()).toEqual(['Me']);
  });
});

describe('signing out', () => {
  it('asks first, moving to the question, with no request', async () => {
    const { operations } = renderAt('/');
    await screen.findByRole('link', { name: 'Settings' });
    await userEvent.click(signOutButton());
    expect(document.activeElement).toBe(question());
    expect(question()!.textContent).toContain(
      'You’re signed in as pat@example.com. Everyone using this computer will have to sign in again.',
    );
    expect(operations()).toEqual(['Me']);
    expect(removeUser).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves the email out when the session has none', async () => {
    signedInAs(undefined);
    renderAt('/');
    await userEvent.click(signOutButton());
    expect(question()!.querySelector('p')!.textContent).toBe('Everyone using this computer will have to sign in again.');
  });

  it.each([
    ['Stay signed in', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Stay signed in' }))],
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
  ])('closes on %s, and returns to the button', async (_, answer) => {
    renderAt('/');
    const user = userEvent.setup();
    await user.click(signOutButton());
    await answer(user);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(signOutButton());
    expect(removeUser).not.toHaveBeenCalled();
  });

  it('closes on a second press of the header’s button, which says whether it is open', async () => {
    renderAt('/');
    const user = userEvent.setup();
    const button = signOutButton();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(question()).toBeNull();
  });

  const askOnSearchPage = async () => {
    renderAt('/p/p-2/search');
    await switchSam();
    await userEvent.click(signOutButton());
    return screen.getByRole('button', { name: 'in the page' });
  };

  it('closes when the keyboard moves into the page, leaving the focus there', async () => {
    const inPage = await askOnSearchPage();
    act(() => inPage.focus());
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(inPage);
  });

  it('scrolls what the keyboard moved to out from under the header', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const inPage = await askOnSearchPage();
    vi.spyOn(document.querySelector('header')!, 'getBoundingClientRect').mockReturnValue({ bottom: 63 } as DOMRect);
    vi.spyOn(inPage, 'getBoundingClientRect').mockReturnValue({ top: 20 } as DOMRect);
    act(() => inPage.focus());
    await waitFor(() => expect(scrollBy).toHaveBeenCalledWith(0, -51));
    scrollBy.mockRestore();
  });

  it('stays open when a click focuses something in the page', async () => {
    const inPage = await askOnSearchPage();
    // What a browser answers for focus that came from the mouse; happy-dom always says yes.
    vi.spyOn(inPage, 'matches').mockReturnValue(false);
    act(() => inPage.focus());
    expect(question()).toBeTruthy();
  });

  it('stays open when focus moves within the header', async () => {
    await askOnSearchPage();
    act(() => gear()!.focus());
    expect(question()).toBeTruthy();
  });

  it('stays open when focus goes nowhere, as on a click that focuses nothing', async () => {
    await askOnSearchPage();
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    expect(question()).toBeTruthy();
  });

  it('forgets the question when the page changes', async () => {
    const { router } = renderAt('/');
    await userEvent.click(signOutButton());
    await router.navigate('/settings');
    await waitFor(() => expect(question()).toBeNull());
  });

  it('signs out once confirmed', async () => {
    renderAt('/');
    const user = userEvent.setup();
    await user.click(signOutButton());
    await user.click(within(question()!).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(logoutUrl('https://books.example')));
    expect(removeUser).toHaveBeenCalled();
  });
});
