import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const adult = (id: string, email: string | null, isYou = false) => ({ __typename: 'Adult', id, email, isYou });
const adults = (...items: ReturnType<typeof adult>[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', adults: items } },
});
const YOU = adult('a-1', 'pat@example.test', true);
const ALEX = adult('a-2', 'alex@example.test');
const removed = { data: { removeAdult: true } };
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const renewed = () => ({
  data: { renewParentUnlock: { __typename: 'ParentUnlock', token: 'parent', expiresAt: new Date(Date.now() + 600_000).toISOString() } },
});

const renderSettings = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    SettingsProfiles: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
    SettingsGoals: { data: { family: { __typename: 'Family', id: 'f-1', today: '2026-06-15', profiles: [] } } },
    SettingsTimezone: { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } },
    SettingsJoinRequests: { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } },
    RenewParentUnlock: renewed,
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({ getAccessToken: async () => 'tok', getParentToken: session.getToken, fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/settings'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return api;
};

const section = async () => within(await screen.findByRole('region', { name: 'Adults who can sign in' }));
const sent = (api: ReturnType<typeof fakeApi>, name: string) =>
  api.calls.flatMap((c, i) => (c.operationName === name ? [api.variables[i]] : []));

async function askToRemoveAlex(handlers: Parameters<typeof fakeApi>[0]) {
  const api = renderSettings(handlers);
  const s = await section();
  const user = userEvent.setup();
  await user.click(await s.findByRole('button', { name: 'Remove access for alex@example.test' }));
  return { api, s, user };
}

describe('the adults section of the settings', () => {
  it('sits under the readers', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    await section();
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 2)).toEqual(['Readers', 'Adults who can sign in']);
  });

  it('lists each account by email in the order sent, saying which is yours', async () => {
    renderSettings({ SettingsAdults: adults(ALEX, YOU) });
    const s = await section();
    await s.findByText('pat@example.test');
    const items = s.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['alex@example.testRemove access', 'pat@example.testYou']);
  });

  it('says so for an account with no stored email', async () => {
    renderSettings({ SettingsAdults: adults(YOU, adult('a-3', null)) });
    const s = await section();
    expect(await s.findByText('Email not known yet')).toBeTruthy();
  });

  it('says that removing an adult removes no reader or books', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    const s = await section();
    expect(s.getByText(/removing an adult here doesn’t remove a reader or any books/)).toBeTruthy();
  });

  it('offers no way to remove yourself', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    const s = await section();
    await s.findByText('pat@example.test');
    expect(s.queryByRole('button')).toBeNull();
  });

  it('asks first, saying what it does, and focuses the question', async () => {
    const { api, s } = await askToRemoveAlex({ SettingsAdults: adults(YOU, ALEX) });
    const question = s.getByRole('group', { name: /Remove access for alex@example\.test\?/ });
    expect(question.textContent).toContain('They can no longer see your family.');
    expect(question.textContent).toContain('Every computer or phone signed in as them loses access too, including one a child uses.');
    expect(question.textContent).toContain('No reader and no book is deleted.');
    expect(document.activeElement).toBe(question);
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it('removes no one when access is kept, and returns focus to the button that asked', async () => {
    const { api, s, user } = await askToRemoveAlex({ SettingsAdults: adults(YOU, ALEX) });
    await user.click(s.getByRole('button', { name: 'Keep access' }));
    expect(s.queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(s.getByRole('button', { name: 'Remove access for alex@example.test' }));
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it('removes the account asked about, says so, and focuses the heading', async () => {
    const { api, s, user } = await askToRemoveAlex({
      SettingsAdults: [adults(YOU, ALEX), adults(YOU)],
      RemoveAdult: removed,
    });
    await user.click(s.getByRole('button', { name: 'Yes, remove access' }));
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-2' }]);
    expect(s.getByRole('status').textContent).toBe('Access removed');
    expect(document.activeElement).toBe(s.getByRole('heading', { name: 'Adults who can sign in' }));
  });

  it('keeps the row and the question when the removal does not get through', async () => {
    const { api, s, user } = await askToRemoveAlex({
      SettingsAdults: adults(YOU, ALEX),
      RemoveAdult: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await user.click(s.getByRole('button', { name: 'Yes, remove access' }));
    expect((await s.findByRole('alert')).textContent).toContain('Couldn’t reach the server');
    expect(s.getByRole('button', { name: 'Yes, remove access' })).toBeTruthy();
    expect(sent(api, 'SettingsAdults')).toHaveLength(1);
  });

  it('reloads the list when the account was already gone, keeping the reason on screen', async () => {
    const { s, user } = await askToRemoveAlex({
      SettingsAdults: [adults(YOU, ALEX), adults(YOU)],
      RemoveAdult: failure('Account not found', 'NOT_FOUND'),
    });
    await user.click(s.getByRole('button', { name: 'Yes, remove access' }));
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(s.getByRole('alert').textContent).toContain('Account not found');
    expect(s.queryByRole('group')).toBeNull();
    expect(s.queryByText('Access removed')).toBeNull();
    expect(document.activeElement).toBe(s.getByRole('heading', { name: 'Adults who can sign in' }));
  });

  it('lists a newly approved adult without reopening the page', async () => {
    renderSettings({
      SettingsAdults: [adults(YOU), adults(YOU, ALEX)],
      SettingsJoinRequests: {
        data: {
          family: {
            __typename: 'Family',
            id: 'f-1',
            joinRequests: [{ __typename: 'JoinRequest', id: 'r-1', email: 'alex@example.test', requestedAt: '2026-11-11T12:00:00.000Z' }],
          },
        },
      },
      ApproveJoinRequest: { data: { approveJoinRequest: true } },
    });
    const s = await section();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Approve alex@example.test' }));
    await user.click(screen.getByRole('button', { name: 'Yes, let them in: alex@example.test' }));
    expect(await s.findByText('alex@example.test')).toBeTruthy();
  });
});
