import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { AuthProvider } from 'react-oidc-context';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from './fakeApi.ts';
import { testSettings } from './signInSettings.ts';

vi.mock('../src/Home.tsx', () => ({ default: () => <p>picker page</p> }));

const sessionKey = `oidc.user:https://cognito-idp.us-west-2.amazonaws.com/${testSettings.userPoolId}:${testSettings.clientId}`;
const idToken = `header.${btoa(JSON.stringify({ sub: 'reader' }))}.signature`;

const storeEndedSession = () =>
  window.localStorage.setItem(
    sessionKey,
    JSON.stringify({
      access_token: 'old',
      refresh_token: 'refresh',
      id_token: idToken,
      token_type: 'Bearer',
      scope: 'openid email profile',
      profile: { sub: 'reader' },
      expires_at: 0,
    }),
  );

const tokens = () =>
  Response.json({ access_token: 'new', id_token: idToken, token_type: 'Bearer', expires_in: 3600 });

const refusal = () => Response.json({ error: 'invalid_grant' }, { status: 400 });

const offline = () => {
  throw new TypeError('Failed to fetch');
};

function fakeTokenEndpoint(...replies: (() => Response | Promise<Response>)[]) {
  const endpoint = vi.fn(async (url: string) => {
    expect(url).toBe(`${testSettings.signInUrl}/oauth2/token`);
    const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
    return reply();
  });
  vi.stubGlobal('fetch', endpoint);
  return endpoint;
}

// Every heading that was ever on the page, so one that only flashed is caught.
const headings = new Set<string>();
const observer = new MutationObserver(() => {
  document.querySelectorAll('h1').forEach((heading) => headings.add(heading.textContent!));
});

async function loadAuth() {
  (await import('../src/config.ts')).setSignInSettings(testSettings);
  return import('../src/auth.ts');
}

async function openApp() {
  // A fresh module per test, so no session or expiry carries over.
  vi.resetModules();
  const auth = await loadAuth();
  const userManager = auth.userManager();
  const { getAccessToken } = auth;
  const { createApolloClient } = await import('../src/apollo.ts');
  const { routes } = await import('../src/routes.tsx');
  const api = fakeApi({ Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } } });
  const client = createApolloClient({ getAccessToken, fetch: api.fetch });
  const router = createMemoryRouter(routes, { initialEntries: ['/'] });
  render(
    <StrictMode>
      <AuthProvider userManager={userManager}>
        <ApolloProvider client={client}>
          <RouterProvider router={router} />
        </ApolloProvider>
      </AuthProvider>
    </StrictMode>,
  );
  return { api, userManager };
}

const signOutButton = () => screen.getByRole('button', { name: 'Sign out' }) as HTMLButtonElement;

beforeEach(() => {
  headings.clear();
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
});

afterEach(() => {
  observer.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('opening the app with an ended session', () => {
  it('renews once and goes to the page, without showing the card', async () => {
    storeEndedSession();
    const cognito = fakeTokenEndpoint(tokens);
    const { api } = await openApp();
    await screen.findByText('picker page');
    await screen.findByRole('link', { name: 'Settings' });
    expect(cognito).toHaveBeenCalledTimes(1);
    expect([...headings]).toEqual([]);
    expect(api.calls.map((call) => call.authorization)).toEqual(['Bearer new']);
  });

  it('shows the signed-in header, asking the API nothing, while a slow renewal runs', async () => {
    storeEndedSession();
    let answer!: (reply: Response) => void;
    const cognito = fakeTokenEndpoint(() => new Promise<Response>((resolve) => (answer = resolve)));
    const { api } = await openApp();
    await waitFor(() => expect(signOutButton().disabled).toBe(true));
    await waitFor(() => expect(cognito).toHaveBeenCalled());
    expect(screen.getByText('Signing in…')).toBeTruthy();
    expect(api.calls).toEqual([]);
    answer(tokens());
    await screen.findByText('picker page');
    expect(signOutButton().disabled).toBe(false);
  });

  it('says the session expired when Cognito refuses', async () => {
    storeEndedSession();
    fakeTokenEndpoint(refusal);
    await openApp();
    await screen.findByRole('heading', { name: 'Your session expired. Sign in again.' });
    expect([...headings]).toEqual(['Your session expired. Sign in again.']);
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(window.localStorage.getItem(sessionKey)).toBeNull();
  });

  it.each([
    [500, 'server_error'],
    [429, 'too_many_requests'],
  ])('keeps the session on a %i that names an OAuth error', async (status, error) => {
    storeEndedSession();
    const cognito = fakeTokenEndpoint(() => Response.json({ error }, { status }));
    await openApp();
    await screen.findByRole('heading', { name: 'Couldn’t reach sign-in' });
    expect(window.localStorage.getItem(sessionKey)).toContain('refresh');
    expect(cognito).toHaveBeenCalledTimes(1);
  });

  it('stops at the unreachable card when the new token has already ended', async () => {
    storeEndedSession();
    const cognito = fakeTokenEndpoint(() =>
      Response.json({ access_token: 'new', id_token: idToken, token_type: 'Bearer', expires_in: 0 }),
    );
    await openApp();
    await screen.findByRole('heading', { name: 'Couldn’t reach sign-in' });
    expect(cognito).toHaveBeenCalledTimes(1);
  });

  it('keeps the card and the focus through a retry, and announces each failure', async () => {
    storeEndedSession();
    let fail!: () => void;
    const held = () => new Promise<Response>((_, reject) => (fail = () => reject(new TypeError('Failed to fetch'))));
    const cognito = fakeTokenEndpoint(offline, held);
    await openApp();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Check your connection.');

    const tryAgain = screen.getByRole('button', { name: 'Try again' });
    tryAgain.focus();
    await userEvent.keyboard('{Enter}');
    expect(alert.textContent).toBe('Trying again…');
    expect(tryAgain.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(tryAgain);
    await userEvent.keyboard('{Enter}');
    expect(cognito).toHaveBeenCalledTimes(2);

    fail();
    await waitFor(() => expect(alert.textContent).toBe('Check your connection.'));
    expect(screen.getByRole('alert')).toBe(alert);
    expect(document.activeElement).toBe(tryAgain);
    expect(tryAgain.getAttribute('aria-disabled')).toBe('false');
  });

  it('keeps the session when Cognito cannot be reached, and renews on “Try again”', async () => {
    storeEndedSession();
    const cognito = fakeTokenEndpoint(offline, tokens);
    await openApp();
    await screen.findByRole('heading', { name: 'Couldn’t reach sign-in' });
    expect(window.localStorage.getItem(sessionKey)).toContain('refresh');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('picker page');
    await screen.findByRole('link', { name: 'Settings' });
    expect(cognito).toHaveBeenCalledTimes(2);
  });

  it('gives up on a renewal nobody answers', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    storeEndedSession();
    vi.stubGlobal(
      'fetch',
      (_: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason))),
    );
    await openApp();
    await screen.findByText('Signing in…');
    await vi.advanceTimersByTimeAsync(10_000);
    await screen.findByRole('heading', { name: 'Couldn’t reach sign-in' });
  });

  it('exchanges the code, and renews nothing, on the way back from the sign-in page', async () => {
    storeEndedSession();
    const cognito = fakeTokenEndpoint(tokens);
    const assign = vi.fn();
    vi.stubGlobal('location', { origin: window.location.origin, assign });
    void (await loadAuth()).userManager().signinRedirect();
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    const state = new URL(assign.mock.calls[0]![0] as string).searchParams.get('state');
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', cognito);
    window.history.replaceState(null, '', `/?code=abc&state=${state}`);

    await openApp();
    await screen.findByText('picker page');
    expect(cognito).toHaveBeenCalledTimes(1);
    const [, request] = cognito.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(request.body)).toContain('grant_type=authorization_code');
    expect([...headings]).toEqual([]);
  });

  it('asks nothing of anyone when no session is stored', async () => {
    const cognito = fakeTokenEndpoint(tokens);
    const { api } = await openApp();
    await screen.findByRole('heading', { name: 'Welcome back' });
    expect(cognito).not.toHaveBeenCalled();
    expect(api.calls).toEqual([]);
  });
});
