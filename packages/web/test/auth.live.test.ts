import { beforeAll, describe, expect, it, vi } from 'vitest';
import { oidcMetadata, authority, readSignInSettings, setSignInSettings, signInSettings } from '../src/config.ts';
import { userManager } from '../src/auth.ts';

// Talks to the live site and its user pool (public endpoints, no credentials), so it only runs with
// VITE_LIVE_COGNITO=1.
describe.skipIf(!import.meta.env.VITE_LIVE_COGNITO)('sign-in settings (live)', () => {
  beforeAll(async () => {
    const published = await fetch('https://books.gnlfamily.com/config.json');
    setSignInSettings(readSignInSettings(await published.json()));
  });

  it('builds the issuer and addresses the pool’s OIDC discovery document lists', async () => {
    const discovered = await (await fetch(`${authority()}/.well-known/openid-configuration`)).json();
    expect(discovered).toMatchObject(oidcMetadata());
  });

  it('builds an authorization-code + PKCE request for the app client, back to this origin', async () => {
    // signinRedirect navigates away; capture the address it would go to instead.
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, assign });
    // It only settles when the page unloads, so wait for the navigation instead.
    void userManager().signinRedirect({ redirectMethod: 'assign', state: { returnTo: '/p/abc' } });
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    vi.unstubAllGlobals();
    const url = new URL(assign.mock.calls[0]![0] as string);
    expect(url.pathname).toBe('/oauth2/authorize');
    expect(url.searchParams.get('client_id')).toBe(signInSettings().clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(window.location.origin);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    // The page to return to is kept with the request's state, in localStorage.
    const saved = JSON.parse(window.localStorage.getItem(`oidc.${url.searchParams.get('state')}`) ?? 'null');
    expect(saved?.data).toEqual({ returnTo: '/p/abc' });
  });
});
