import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testSettings } from './signInSettings.ts';

vi.mock('../src/Home.tsx', () => ({ default: () => <p>picker page</p> }));

const idToken = `header.${btoa(JSON.stringify({ sub: 'reader' }))}.signature`;

function fakeSite(config: () => Response) {
  const fetch = vi.fn(async (url: string) => {
    if (url === '/config.json') return config();
    if (url === '/graphql') return Response.json({ data: { me: { __typename: 'Account', familyId: 'f-1' } } });
    return Response.json({ access_token: 'new', id_token: idToken, token_type: 'Bearer', expires_in: 3600 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

// The entry script runs on import, so each call is one page load.
async function loadPage(path: string) {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  await import('../src/main.tsx');
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('opening the app', () => {
  // The key is spelled out: a stored session is found again only if it never changes.
  it('finds the session stored under the key the app has always used', async () => {
    window.localStorage.setItem(
      'oidc.user:https://cognito-idp.us-west-2.amazonaws.com/us-west-2_4TQuvImgw:1l3hn5l1gsngb3qvvckpogstvc',
      JSON.stringify({
        access_token: 'stored',
        id_token: idToken,
        token_type: 'Bearer',
        scope: 'openid email profile',
        profile: { sub: 'reader' },
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      }),
    );
    fakeSite(() => Response.json(testSettings));

    await loadPage('/');

    expect(await screen.findByText('picker page')).toBeTruthy();
  });

  it('returns someone who signed in from a deep link to that page', async () => {
    const fetch = fakeSite(() => Response.json(testSettings));
    const assign = vi.fn();
    const realLocation = window.location;

    await loadPage('/settings?tab=goals');
    await screen.findByRole('button', { name: 'Sign in' });
    vi.stubGlobal('location', { origin: realLocation.origin, assign });
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    const signInPage = new URL(assign.mock.calls[0]![0] as string);
    vi.stubGlobal('location', realLocation);
    await loadPage(`/?code=abc&state=${signInPage.searchParams.get('state')}`);

    expect(signInPage.origin + signInPage.pathname).toBe('https://books-auth.gnlfamily.com/oauth2/authorize');
    expect(signInPage.searchParams.get('client_id')).toBe(testSettings.clientId);
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/settings?tab=goals'));
    expect(fetch.mock.calls.map(([url]) => url)).toContain('https://books-auth.gnlfamily.com/oauth2/token');
  });

  it('gives up on a config.json that never answers after 10 seconds, and says it couldn’t start', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
        ),
    );
    vi.stubGlobal('fetch', fetch);

    await loadPage('/');
    limit.abort(new DOMException('signal timed out', 'TimeoutError'));

    expect(await screen.findByRole('heading', { name: 'Couldn’t start Family Library' })).toBeTruthy();
    expect(timeout).toHaveBeenCalledWith(10_000);
  });

  it.each([
    ['is missing', () => new Response('<Error />', { status: 403 })],
    ['isn’t JSON', () => new Response('<!doctype html>')],
    ['lacks a value', () => Response.json({ ...testSettings, userPoolId: '' })],
  ])('says it couldn’t start, with a way to try again, when config.json %s', async (_, config) => {
    const fetch = fakeSite(config);
    const reload = vi.fn();

    await loadPage('/?code=abc&state=xyz');
    await screen.findByRole('heading', { name: 'Couldn’t start Family Library' });
    const address = window.location.search;
    vi.stubGlobal('location', { reload });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(reload).toHaveBeenCalled();
    expect(address).toBe('?code=abc&state=xyz');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/config.json']);
  });
});
