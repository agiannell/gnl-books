import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authority,
  fetchSignInSettings,
  logoutUrl,
  oidcMetadata,
  readSignInSettings,
  setSignInSettings,
  signInSettings,
} from '../src/config.ts';
import { testSettings } from './signInSettings.ts';

const answering = (response: Response) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('before config.json is loaded', () => {
  it('refuses to hand out settings', () => {
    expect(() => signInSettings()).toThrow('before config.json was loaded');
  });
});

describe('fetchSignInSettings', () => {
  it('reads the file at the site’s root', async () => {
    const fetch = vi.fn(async (_url: string) => Response.json(testSettings));
    vi.stubGlobal('fetch', fetch);

    await expect(fetchSignInSettings()).resolves.toEqual(testSettings);
    expect(fetch.mock.calls[0]![0]).toBe('/config.json');
  });

  // S3 behind CloudFront answers a missing file with 403, as XML.
  it('refuses a missing file', async () => {
    answering(new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 }));

    await expect(fetchSignInSettings()).rejects.toThrow('config.json answered 403');
  });

  it('refuses a file that isn’t JSON', async () => {
    answering(new Response('<!doctype html>'));

    await expect(fetchSignInSettings()).rejects.toThrow(SyntaxError);
  });
});

describe('readSignInSettings', () => {
  it.each(Object.keys(testSettings))('refuses a file without %s', (name) => {
    expect(() => readSignInSettings({ ...testSettings, [name]: undefined })).toThrow(`no ${name}`);
  });

  it.each(['', 3, null])('refuses %j for a value', (clientId) => {
    expect(() => readSignInSettings({ ...testSettings, clientId })).toThrow('no clientId');
  });

  it('refuses a file that holds no object', () => {
    expect(() => readSignInSettings(null)).toThrow('no region');
  });

  it('refuses a sign-in address without https', () => {
    expect(() => readSignInSettings({ ...testSettings, signInUrl: 'books-auth.gnlfamily.com' })).toThrow(
      'without https',
    );
  });
});

describe('addresses built from the settings', () => {
  beforeEach(() => {
    setSignInSettings(testSettings);
  });

  it('points the OIDC authority at the user pool’s issuer', () => {
    expect(authority()).toBe('https://cognito-idp.us-west-2.amazonaws.com/us-west-2_4TQuvImgw');
  });

  it('sends sign-in and token requests to books-auth, keeping the pool as issuer', () => {
    expect(oidcMetadata()).toEqual({
      issuer: authority(),
      authorization_endpoint: 'https://books-auth.gnlfamily.com/oauth2/authorize',
      token_endpoint: 'https://books-auth.gnlfamily.com/oauth2/token',
    });
  });

  it('builds Cognito’s logout URL, with the return address encoded', () => {
    const url = new URL(logoutUrl('https://books.gnlfamily.com'));
    expect(url.origin).toBe('https://books-auth.gnlfamily.com');
    expect(url.pathname).toBe('/logout');
    expect(url.searchParams.get('client_id')).toBe(testSettings.clientId);
    expect(url.searchParams.get('logout_uri')).toBe('https://books.gnlfamily.com');
    expect(logoutUrl('http://localhost:5173')).toContain('logout_uri=http%3A%2F%2Flocalhost%3A5173');
  });
});
