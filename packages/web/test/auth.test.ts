import { ErrorResponse, type UserManager } from 'oidc-client-ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testSettings } from './signInSettings.ts';

// The module's functions, with the one manager they all share.
type Auth = Omit<typeof import('../src/auth.ts'), 'userManager'> & { userManager: UserManager };

// A fresh module per test, so the expired flag starts clear.
async function loadAuth(stored: { expired: boolean; access_token: string } | null): Promise<Auth> {
  const auth = await freshAuth();
  const userManager = auth.userManager();
  vi.spyOn(userManager, 'getUser').mockResolvedValue(stored as never);
  vi.spyOn(userManager, 'removeUser').mockResolvedValue();
  return { ...auth, userManager };
}

async function freshAuth() {
  vi.resetModules();
  (await import('../src/config.ts')).setSignInSettings(testSettings);
  return import('../src/auth.ts');
}

const expiredUser = { expired: true, access_token: 'old' };

const renewedUser = { expired: false, access_token: 'new' };

function holdRenewal(auth: Auth) {
  let answer!: (user: typeof renewedUser) => void;
  let fail!: (error: Error) => void;
  const cognito = new Promise<typeof renewedUser>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  const renew = vi.spyOn(auth.userManager, 'signinSilent').mockReturnValue(cognito as never);
  return { renew, answer, fail };
}

const letCallersReachRenewal = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('getAccessToken', () => {
  it('returns the stored token without renewing while it is valid', async () => {
    const auth = await loadAuth({ expired: false, access_token: 'tok' });
    const renew = vi.spyOn(auth.userManager, 'signinSilent');
    await expect(auth.getAccessToken()).resolves.toBe('tok');
    expect(renew).not.toHaveBeenCalled();
  });

  it('returns the renewed token when the stored one has expired', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockResolvedValue({ expired: false, access_token: 'new' } as never);
    await expect(auth.getAccessToken()).resolves.toBe('new');
  });

  it('signs out and reports expiry when Cognito rejects the refresh token', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new ErrorResponse({ error: 'invalid_grant' }));
    await expect(auth.getAccessToken()).resolves.toBeUndefined();
    expect(auth.userManager.removeUser).toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(true);
  });

  it.each([
    ['offline', new TypeError('Failed to fetch')],
    ['Cognito failing', new Error('Bad Gateway (502)')],
  ])('keeps the session when Cognito cannot be reached (%s)', async (_, failure) => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(failure);
    await expect(auth.getAccessToken()).rejects.toHaveProperty('name', 'NetworkError');
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(false);
  });
});

describe('handleUnauthenticated', () => {
  const storedUser = { expired: false, access_token: 'tok' };

  it('keeps the session when renewing after a 401 works', async () => {
    const auth = await loadAuth(storedUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockResolvedValue({ expired: false, access_token: 'new' } as never);
    await auth.handleUnauthenticated();
    expect(auth.isSessionExpired()).toBe(false);
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
  });

  it('signs out after a 401 when Cognito refuses the refresh token', async () => {
    const auth = await loadAuth(storedUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new ErrorResponse({ error: 'invalid_grant' }));
    await auth.handleUnauthenticated();
    expect(auth.isSessionExpired()).toBe(true);
    expect(auth.userManager.removeUser).toHaveBeenCalled();
  });

  it('keeps the session after a 401 when Cognito cannot be reached', async () => {
    const auth = await loadAuth(storedUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new TypeError('Failed to fetch'));
    await auth.handleUnauthenticated();
    expect(auth.isSessionExpired()).toBe(false);
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
  });

  it('shares one renew between 401s that arrive together', async () => {
    const auth = await loadAuth(storedUser);
    const renew = vi
      .spyOn(auth.userManager, 'signinSilent')
      .mockResolvedValue({ expired: false, access_token: 'new' } as never);
    await Promise.all([auth.handleUnauthenticated(), auth.handleUnauthenticated()]);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('treats a 401 with no stored session as expired, with nothing to renew', async () => {
    const auth = await loadAuth(null);
    const renew = vi.spyOn(auth.userManager, 'signinSilent');
    await auth.handleUnauthenticated();
    expect(renew).not.toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(true);
  });
});

describe('sharing a renewal', () => {
  it('renews once for requests that arrive together and gives them all the new token', async () => {
    const auth = await loadAuth(expiredUser);
    const { renew, answer } = holdRenewal(auth);
    const tokens = Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken()]);
    await letCallersReachRenewal();
    answer(renewedUser);
    await expect(tokens).resolves.toEqual(['new', 'new', 'new']);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('has a 401 join the renewal a request started', async () => {
    const auth = await loadAuth(expiredUser);
    const { renew, answer } = holdRenewal(auth);
    const token = auth.getAccessToken();
    await letCallersReachRenewal();
    const afterRefusal = auth.handleUnauthenticated();
    await letCallersReachRenewal();
    answer(renewedUser);
    await Promise.all([token, afterRefusal]);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('has a request join the renewal a 401 started', async () => {
    const auth = await loadAuth(expiredUser);
    const { renew, answer } = holdRenewal(auth);
    const afterRefusal = auth.handleUnauthenticated();
    await letCallersReachRenewal();
    const token = auth.getAccessToken();
    await letCallersReachRenewal();
    answer(renewedUser);
    await afterRefusal;
    await expect(token).resolves.toBe('new');
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('reports expiry once to everyone waiting when Cognito refuses', async () => {
    const auth = await loadAuth(expiredUser);
    const { fail } = holdRenewal(auth);
    const listener = vi.fn();
    auth.subscribeSessionExpired(listener);
    const waiting = Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.handleUnauthenticated()]);
    await letCallersReachRenewal();
    fail(new ErrorResponse({ error: 'invalid_grant' }));
    await expect(waiting).resolves.toEqual([undefined, undefined, undefined]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(auth.userManager.removeUser).toHaveBeenCalledTimes(1);
  });

  it('gives everyone waiting the network error and keeps the session when the connection drops', async () => {
    const auth = await loadAuth(expiredUser);
    const { fail } = holdRenewal(auth);
    const waiting = Promise.allSettled([auth.getAccessToken(), auth.getAccessToken()]);
    await letCallersReachRenewal();
    fail(new TypeError('Failed to fetch'));
    const networkError = { status: 'rejected', reason: expect.objectContaining({ name: 'NetworkError' }) };
    await expect(waiting).resolves.toEqual([networkError, networkError]);
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(false);
  });

  it('renews again for the next request after a dropped connection', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(renewedUser as never);
    await expect(auth.getAccessToken()).rejects.toHaveProperty('name', 'NetworkError');
    await expect(auth.getAccessToken()).resolves.toBe('new');
  });

  it('does not reuse a renewal that already succeeded', async () => {
    const auth = await loadAuth(expiredUser);
    const renew = vi.spyOn(auth.userManager, 'signinSilent').mockResolvedValue(renewedUser as never);
    await auth.getAccessToken();
    await auth.getAccessToken();
    expect(renew).toHaveBeenCalledTimes(2);
  });
});

describe('renewEndedSession', () => {
  it('renews an ended session', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockResolvedValue(renewedUser as never);
    await expect(auth.renewEndedSession()).resolves.toBe('renewed');
  });

  it('reports expiry when Cognito refuses', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new ErrorResponse({ error: 'invalid_grant' }));
    await expect(auth.renewEndedSession()).resolves.toBe('signed-out');
    expect(auth.isSessionExpired()).toBe(true);
    expect(auth.userManager.removeUser).toHaveBeenCalled();
  });

  it('keeps the session when Cognito cannot be reached', async () => {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(auth.renewEndedSession()).resolves.toBe('unreachable');
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(false);
  });

  it('shares one renewal with a request that needs it at the same time', async () => {
    const auth = await loadAuth(expiredUser);
    const { renew, answer } = holdRenewal(auth);
    const waiting = Promise.all([auth.renewEndedSession(), auth.renewEndedSession(), auth.getAccessToken()]);
    await letCallersReachRenewal();
    answer(renewedUser);
    await expect(waiting).resolves.toEqual(['renewed', 'renewed', 'new']);
    expect(renew).toHaveBeenCalledTimes(1);
  });

  it('announces a session another tab already renewed, without renewing it', async () => {
    const auth = await loadAuth(renewedUser);
    const renew = vi.spyOn(auth.userManager, 'signinSilent');
    await expect(auth.renewEndedSession()).resolves.toBe('renewed');
    expect(auth.userManager.getUser).toHaveBeenLastCalledWith(true);
    expect(renew).not.toHaveBeenCalled();
  });

  it('announces a sign-out from another tab, without calling it expired', async () => {
    const auth = await loadAuth(null);
    await expect(auth.renewEndedSession()).resolves.toBe('signed-out');
    expect(auth.userManager.removeUser).toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(false);
  });
});

describe.each(['server_error', 'too_many_requests'])('an OAuth error other than invalid_grant (%s)', (code) => {
  async function loadRefusing() {
    const auth = await loadAuth(expiredUser);
    vi.spyOn(auth.userManager, 'signinSilent').mockRejectedValue(new ErrorResponse({ error: code }));
    return auth;
  }

  function expectSessionKept(auth: Auth) {
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
    expect(auth.isSessionExpired()).toBe(false);
  }

  it('leaves a request with a network error', async () => {
    const auth = await loadRefusing();
    await expect(auth.getAccessToken()).rejects.toHaveProperty('name', 'NetworkError');
    expectSessionKept(auth);
  });

  it('keeps the session after a 401', async () => {
    const auth = await loadRefusing();
    await auth.handleUnauthenticated();
    expectSessionKept(auth);
  });

  it('counts as unreachable when the app opens', async () => {
    const auth = await loadRefusing();
    await expect(auth.renewEndedSession()).resolves.toBe('unreachable');
    expectSessionKept(auth);
  });

  it('keeps the session when the background renewal gets it', async () => {
    const auth = await loadRefusing();
    auth.handleSilentRenewError(new ErrorResponse({ error: code }));
    expectSessionKept(auth);
  });
});

describe('sessionExpired', () => {
  it('tells subscribers once, however many times expiry is reported', async () => {
    const auth = await loadAuth(null);
    const listener = vi.fn();
    auth.subscribeSessionExpired(listener);
    await Promise.all([auth.sessionExpired(), auth.sessionExpired()]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(auth.isSessionExpired()).toBe(true);
  });

  it('stops telling a subscriber who unsubscribed', async () => {
    const auth = await loadAuth(null);
    const listener = vi.fn();
    auth.subscribeSessionExpired(listener)();
    await auth.sessionExpired();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('sign-in addresses', () => {
  const hostedUi = 'https://books-auth.gnlfamily.com';
  const issuer = 'https://cognito-idp.us-west-2.amazonaws.com/us-west-2_4TQuvImgw';
  // Spelled out: a session is found again only if this key never changes.
  const sessionKey = `oidc.user:${issuer}:1l3hn5l1gsngb3qvvckpogstvc`;

  const idToken = `header.${btoa(JSON.stringify({ sub: 'reader' }))}.signature`;
  const storedSession = {
    access_token: 'old',
    refresh_token: 'refresh',
    id_token: idToken,
    token_type: 'Bearer',
    scope: 'openid email profile',
    profile: { sub: 'reader' },
    expires_at: 0,
  };

  // Answers discovery with other addresses, as Cognito's would once the pool has its own domain.
  function fakeCognito() {
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      requested.push(input);
      const elsewhere = {
        issuer,
        authorization_endpoint: 'https://elsewhere.example/oauth2/authorize',
        token_endpoint: 'https://elsewhere.example/oauth2/token',
      };
      const tokens = { access_token: 'new', id_token: idToken, token_type: 'Bearer', expires_in: 3600 };
      return Response.json(input.includes('openid-configuration') ? elsewhere : tokens);
    });
    return requested;
  }

  async function freshUserManager() {
    return (await freshAuth()).userManager();
  }

  async function signInAddress(userManager: Awaited<ReturnType<typeof freshUserManager>>) {
    const assign = vi.fn();
    vi.stubGlobal('location', { origin: window.location.origin, assign });
    // It only settles when the page unloads, so wait for the navigation instead.
    void userManager.signinRedirect();
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    return new URL(assign.mock.calls[0]![0] as string);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('keeps a session stored before the addresses were written down', async () => {
    window.localStorage.setItem(sessionKey, JSON.stringify(storedSession));
    const userManager = await freshUserManager();
    await expect(userManager.getUser()).resolves.toMatchObject({ refresh_token: 'refresh' });
  });

  it('goes to config’s address to sign in, without asking for Cognito’s list', async () => {
    const requested = fakeCognito();
    const url = await signInAddress(await freshUserManager());
    expect(url.origin + url.pathname).toBe(`${hostedUi}/oauth2/authorize`);
    expect(requested).toEqual([]);
  });

  it('exchanges the code at config’s token endpoint, and asks nothing else', async () => {
    const requested = fakeCognito();
    const userManager = await freshUserManager();
    const state = (await signInAddress(userManager)).searchParams.get('state');
    await userManager.signinCallback(`${window.location.origin}/?code=abc&state=${state}`);
    expect(requested).toEqual([`${hostedUi}/oauth2/token`]);
  });

  it('renews at config’s token endpoint, and asks nothing else', async () => {
    window.localStorage.setItem(sessionKey, JSON.stringify(storedSession));
    const requested = fakeCognito();
    const userManager = await freshUserManager();
    await expect(userManager.signinSilent()).resolves.toMatchObject({ access_token: 'new' });
    expect(requested).toEqual([`${hostedUi}/oauth2/token`]);
  });
});

describe('handleSilentRenewError', () => {
  it('signs out when the background renew was refused', async () => {
    const auth = await loadAuth(null);
    auth.handleSilentRenewError(new ErrorResponse({ error: 'invalid_grant' }));
    expect(auth.isSessionExpired()).toBe(true);
    expect(auth.userManager.removeUser).toHaveBeenCalled();
  });

  it('keeps the session when the background renew could not reach Cognito', async () => {
    const auth = await loadAuth(null);
    auth.handleSilentRenewError(new Error('Network timed out'));
    expect(auth.isSessionExpired()).toBe(false);
    expect(auth.userManager.removeUser).not.toHaveBeenCalled();
  });
});
