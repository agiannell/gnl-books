import { ApolloProvider } from '@apollo/client/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { logoutUrl, setSignInSettings } from '../src/config.ts';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { testSettings } from './signInSettings.ts';

setSignInSettings(testSettings);

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('react-oidc-context', () => ({ useAuth }));
// The page behind the gate is Home's business; here it is only a marker.
vi.mock('../src/Home.tsx', () => ({ default: () => <p>home page</p> }));

const removeUser = vi.fn();
const assign = vi.fn();

const renderApp = () => {
  const api = fakeApi({ Me: { data: { me: { __typename: 'Account', familyId: null } } } });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes);
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return { ...api, router };
};

beforeEach(() => {
  removeUser.mockReset().mockResolvedValue(undefined);
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, origin: 'https://books.gnlfamily.com', assign });
});

describe('App', () => {
  it('shows the page and a sign-out button to a signed-in user', () => {
    useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true, removeUser });
    renderApp();
    expect(screen.getByText('home page')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('shows no page and no sign-out button to a signed-out user, and asks the API nothing', async () => {
    useAuth.mockReturnValue({ isLoading: false, isAuthenticated: false, removeUser, signinRedirect: vi.fn() });
    const api = renderApp();
    expect(screen.queryByText('home page')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    // Gives a wrongly sent request time to leave.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.calls).toEqual([]);
  });

  describe('where a page opens', () => {
    async function moveAround() {
      useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true, removeUser });
      const { router } = renderApp();
      await act(() => router.navigate('/elsewhere'));
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      return { router, scrollTo };
    }

    it('is at the top after following a link', async () => {
      const { router, scrollTo } = await moveAround();
      await act(() => router.navigate('/'));
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      scrollTo.mockRestore();
    });

    it('is where the reader was on Back', async () => {
      const { router, scrollTo } = await moveAround();
      vi.stubGlobal('scrollY', 640);
      await act(() => router.navigate('/'));
      vi.stubGlobal('scrollY', 0);
      await act(() => router.navigate(-1));
      expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
      scrollTo.mockRestore();
      vi.unstubAllGlobals();
    });
  });

  it('signs out of the app first, then of the Hosted UI', async () => {
    useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true, removeUser });
    const order: string[] = [];
    // Finishes after a delay, so only code that waits for it records it first.
    removeUser.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push('removeUser');
    });
    assign.mockImplementation(() => void order.push('assign'));
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(logoutUrl('https://books.gnlfamily.com')));
    expect(order).toEqual(['removeUser', 'assign']);
  });
});
