import { ErrorResponse } from 'oidc-client-ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Auth = typeof import('../src/auth.ts');

// A fresh module per test, so the expired flag starts clear.
async function loadAuth(stored: { expired: boolean; access_token: string } | null): Promise<Auth> {
  vi.resetModules();
  const auth = await import('../src/auth.ts');
  vi.spyOn(auth.userManager, 'getUser').mockResolvedValue(stored as never);
  vi.spyOn(auth.userManager, 'removeUser').mockResolvedValue();
  return auth;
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
