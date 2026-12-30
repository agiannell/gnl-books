import { ApolloProvider } from '@apollo/client/react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

const me = (familyId: string | null) => ({ data: { me: { __typename: 'Account', familyId } } });
const forbidden = { errors: [{ message: 'Not authorized', extensions: { code: 'FORBIDDEN' } }] };
const noRequest = { data: { joinRequestExpiresAt: null, joinRequestDenied: false, ...me(null).data } };

function open(path: string, handlers: Parameters<typeof fakeApi>[0], onNoFamily: () => void) {
  const api = fakeApi(handlers);
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    onNoFamily,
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
  return api;
}

const settingsRefused = {
  SettingsProfiles: forbidden,
  SettingsAdults: forbidden,
  SettingsJoinRequests: forbidden,
  SettingsGoals: forbidden,
  SettingsTimezone: forbidden,
  RenewParentUnlock: forbidden,
};

describe('someone removed from their family', () => {
  it.each([
    ['open Settings', '/settings', settingsRefused],
    ['open book page', '/p/p-1/book/b-1', { BookPage: forbidden }],
    ['open shelves', '/p/p-1', { ProfilePage: forbidden }],
  ])('is noticed on the next request of an %s', async (_name, path, refused) => {
    const leave = vi.fn();
    open(path, { Me: me(null), ...refused }, leave);
    await waitFor(() => expect(leave).toHaveBeenCalled());
  });

  it('then sees the page for someone without a family', async () => {
    const family = { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } };
    const reload = () => {
      cleanup();
      open('/', { Me: me(null), JoinRequestStatus: noRequest }, () => undefined);
    };
    open('/', { Me: [me('f-1'), me(null)], Family: family, CurrentReads: forbidden }, reload);

    expect(await screen.findByRole('button', { name: 'Join someone else’s family instead' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is left where they are when a refusal comes and they still have a family', async () => {
    const leave = vi.fn();
    const api = open('/p/p-1/book/b-1', { Me: me('f-1'), Family: forbidden, BookPage: forbidden }, leave);
    await screen.findByRole('alert');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(api.calls.filter((c) => c.operationName === 'Me').length).toBeGreaterThan(1));
    expect(leave).not.toHaveBeenCalled();
  });
});
