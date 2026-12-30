import { ErrorResponse, UserManager, WebStorageStateStore } from 'oidc-client-ts';
import { authority, oidcMetadata, signInSettings } from './config.ts';
import { NetworkError } from './errors.ts';

let created: UserManager | undefined;

/** Built on first use, because the sign-in settings arrive after this module loads. */
export function userManager(): UserManager {
  created ??= createUserManager();
  return created;
}

function createUserManager(): UserManager {
  const manager = new UserManager({
    authority: authority(),
    metadata: oidcMetadata(),
    client_id: signInSettings().clientId,
    // The app client lists the site's origin, with no trailing slash, as a callback.
    redirect_uri: window.location.origin,
    response_type: 'code',
    scope: 'openid email profile',
    // A child's computer should stay signed in (the refresh token lives 365 days),
    // so the session is kept in localStorage rather than sessionStorage, which
    // would sign out whenever the tab closes. The trade-off is that a script
    // injected into the page could read it, so the site must not load third-party
    // scripts.
    userStore: new WebStorageStateStore({ store: window.localStorage }),
    automaticSilentRenew: true,
  });
  manager.events.addSilentRenewError(handleSilentRenewError);
  return manager;
}

let expired = false;
const expiryListeners = new Set<() => void>();

export function isSessionExpired(): boolean {
  return expired;
}

export function subscribeSessionExpired(listener: () => void): () => void {
  expiryListeners.add(listener);
  return () => expiryListeners.delete(listener);
}

/** The session is over: forget it, and tell the sign-in card to say so. Reporting it twice is harmless. */
export async function sessionExpired(): Promise<void> {
  if (expired) return;
  expired = true;
  expiryListeners.forEach((listener) => listener());
  await userManager().removeUser();
}

// Only invalid_grant means the refresh token is dead. Anything else (offline, a timeout, a 5xx or
// 429, whatever its body says) leaves a good session that a later try can renew.
const sessionWasRefused = (error: unknown) => error instanceof ErrorResponse && error.error === 'invalid_grant';

export function handleSilentRenewError(error: Error): void {
  if (sessionWasRefused(error)) void sessionExpired();
}

let renewal: ReturnType<UserManager['signinSilent']> | undefined;

function renewOnce() {
  // Unless passed, oidc-client-ts gives a refresh-token renewal no timeout at all.
  const { silentRequestTimeoutInSeconds } = userManager().settings;
  renewal ??= userManager()
    .signinSilent({ silentRequestTimeoutInSeconds })
    .finally(() => {
      renewal = undefined;
    });
  return renewal;
}

/**
 * The API refused the token. That is not proof the session is over (the token may have expired in
 * transit, or the API failed to check it), so renew once and end the session only if Cognito refuses.
 */
export async function handleUnauthenticated(): Promise<void> {
  if (!(await userManager().getUser())) return sessionExpired();
  try {
    await renewOnce();
  } catch (error) {
    if (sessionWasRefused(error)) await sessionExpired();
  }
}

export type Renewal = 'renewed' | 'signed-out' | 'unreachable';

export async function renewEndedSession(): Promise<Renewal> {
  const user = await userManager().getUser();
  if (!user) {
    // Another tab signed out, and react-oidc-context here still holds the old user.
    await userManager().removeUser();
    return 'signed-out';
  }
  if (!user.expired) {
    // Another tab renewed it, and react-oidc-context here still holds the ended one.
    await userManager().getUser(true);
    return 'renewed';
  }

  try {
    await renewOnce();
    return 'renewed';
  } catch (error) {
    if (!sessionWasRefused(error)) return 'unreachable';
    await sessionExpired();
    return 'signed-out';
  }
}

/**
 * The access token the API expects, refreshed first if the tab slept past its
 * expiry. Undefined when there is no session; throws a NetworkError when
 * Cognito could not be reached, so a dropped connection never signs anyone out.
 */
export async function getAccessToken(): Promise<string | undefined> {
  let user = await userManager().getUser();
  if (user?.expired) {
    try {
      user = await renewOnce();
    } catch (error) {
      if (!sessionWasRefused(error)) throw new NetworkError('Couldn’t reach sign-in', { cause: error });
      await sessionExpired();
      return undefined;
    }
  }
  return user && !user.expired ? user.access_token : undefined;
}
