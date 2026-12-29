// The deploy writes config.json from the stack's resources. Every page load exposes it, so nothing in it is secret.
export type SignInSettings = {
  region: string;
  userPoolId: string;
  clientId: string;
  signInUrl: string;
};

const SETTINGS_TIMEOUT_MS = 10_000;

export function readSignInSettings(file: unknown): SignInSettings {
  const values = (file ?? {}) as Partial<Record<keyof SignInSettings, unknown>>;
  const read = (name: keyof SignInSettings) => {
    const value = values[name];
    if (typeof value !== 'string' || !value) throw new Error(`config.json has no ${name}`);
    return value;
  };

  const settings = {
    region: read('region'),
    userPoolId: read('userPoolId'),
    clientId: read('clientId'),
    signInUrl: read('signInUrl'),
  };
  if (!settings.signInUrl.startsWith('https://')) throw new Error('config.json has a signInUrl without https');
  return settings;
}

export async function fetchSignInSettings(): Promise<SignInSettings> {
  const response = await fetch('/config.json', { signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`config.json answered ${response.status}`);
  return readSignInSettings(await response.json());
}

let loaded: SignInSettings | undefined;

export function setSignInSettings(settings: SignInSettings): void {
  loaded = settings;
}

export function signInSettings(): SignInSettings {
  if (!loaded) throw new Error('Sign-in settings were read before config.json was loaded');
  return loaded;
}

/** The token issuer. The stored session is filed under it, so changing it signs everyone out. */
export const authority = () => {
  const { region, userPoolId } = signInSettings();
  return `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
};

// Not discovered: once the pool has its own domain, Cognito's discovery document lists only that one.
export const oidcMetadata = () => ({
  issuer: authority(),
  authorization_endpoint: `${signInSettings().signInUrl}/oauth2/authorize`,
  token_endpoint: `${signInSettings().signInUrl}/oauth2/token`,
});

/**
 * Cognito has no OIDC end-session endpoint: its own `/logout` ends the Hosted UI
 * session and sends the browser back, to a URL the app client lists as a logout URL.
 */
export const logoutUrl = (origin: string) => {
  const { signInUrl, clientId } = signInSettings();
  return `${signInUrl}/logout?client_id=${clientId}&logout_uri=${encodeURIComponent(origin)}`;
};
