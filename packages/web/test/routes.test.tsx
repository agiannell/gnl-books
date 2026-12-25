import { ApolloProvider } from '@apollo/client/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('react-oidc-context', () => ({ useAuth }));
// The pages are tested on their own; here they are only markers for which one was chosen.
vi.mock('../src/Home.tsx', () => ({ default: () => <p>picker page</p> }));
vi.mock('../src/ProfilePage.tsx', () => ({ default: () => <p>profile page</p> }));
vi.mock('../src/SettingsPage.tsx', () => ({
  default: () => {
    throw new Error('settings broke');
  },
}));

const renderAt = (path: string) => {
  // The header asks; someone with no family keeps it bare.
  const api = fakeApi({ Me: { data: { me: { __typename: 'Account', familyId: null } } } });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </ApolloProvider>,
  );
};
const signedIn = () => useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true, removeUser: vi.fn() });
const signedOut = () =>
  useAuth.mockReturnValue({ isLoading: false, isAuthenticated: false, removeUser: vi.fn(), signinRedirect: vi.fn() });

beforeEach(() => useAuth.mockReset());

describe('routes', () => {
  it('shows the picker at the start', () => {
    signedIn();
    renderAt('/');
    expect(screen.getByText('picker page')).toBeTruthy();
  });

  it('shows a profile’s page at /p/:profileId', () => {
    signedIn();
    renderAt('/p/abc');
    expect(screen.getByText('profile page')).toBeTruthy();
    expect(screen.queryByText('picker page')).toBeNull();
  });

  it.each(['/nope', '/p', '/p/abc/extra/deep', '/search/'])('shows the not-found page, in the frame, at %s', (path) => {
    signedIn();
    renderAt(path);
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByText('Family Library')).toBeTruthy();
    expect(screen.queryByText('profile page')).toBeNull();
  });

  describe('when a page crashes', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    // Unmounting renders App once more, so a throwing useAuth must be gone before cleanup.
    afterEach(() => useAuth.mockReset());

    it('says so in the frame, without the error text, and Go home leads back', async () => {
      signedIn();
      renderAt('/settings');
      expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
      expect(screen.queryByText(/settings broke/)).toBeNull();

      fireEvent.click(screen.getByRole('link', { name: 'Go home' }));
      expect(await screen.findByText('picker page')).toBeTruthy();
    });

    it('offers to reload the page', () => {
      const reload = vi.fn();
      vi.stubGlobal('location', { ...window.location, reload });
      signedIn();
      renderAt('/settings');
      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(reload).toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    it('still says so when the frame itself fails', () => {
      useAuth.mockImplementation(() => {
        throw new Error('auth broke');
      });
      renderAt('/');
      expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Go home' }).getAttribute('href')).toBe('/');
      expect(screen.queryByText(/auth broke/)).toBeNull();
    });
  });

  it.each(['/', '/p/abc', '/nope'])('shows nothing but the sign-in prompt to a signed-out visitor at %s', (path) => {
    signedOut();
    renderAt(path);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText('picker page')).toBeNull();
    expect(screen.queryByText('profile page')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
  });
});
