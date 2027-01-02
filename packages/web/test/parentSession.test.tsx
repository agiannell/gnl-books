import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

const signedIn = vi.hoisted(() => ({ email: undefined as string | undefined }));
vi.mock('react-oidc-context', () => ({ useAuth: () => ({ user: { profile: { email: signedIn.email } } }) }));

// A page that sends one request, to see which headers it carries.
const ME = { data: { me: { __typename: 'Account', familyId: 'f-1' } } };

// The settings page loads the readers once unlocked; these tests are about the lock, so it is an empty family.
const readers = { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } };
const parentCalls = (api: ReturnType<typeof fakeApi>) =>
  api.calls.map((c) => c.operationName).filter((name) => /Parent/.test(name));

const renderSettings = (handlers: Parameters<typeof fakeApi>[0], session = createParentSession()) => {
  const api = fakeApi({
    SettingsProfiles: readers,
    SettingsGoals: { data: { family: { __typename: 'Family', id: 'f-1', today: '2026-06-15', profiles: [] } } },
    SettingsTimezone: { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } },
    SettingsJoinRequests: { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } },
    SettingsAdults: { data: { family: { __typename: 'Family', id: 'f-1', adults: [] } } },
    ...handlers,
  });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/settings'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { api, session };
};

const unlockReply = (token = 'parent-1', expiresAt = new Date(Date.now() + 120_000).toISOString()) => ({
  data: { unlockParent: { __typename: 'ParentUnlock', token, expiresAt } },
});
const renewReply = (token: string, expiresAt = new Date(Date.now() + 120_000).toISOString()) => ({
  data: { renewParentUnlock: { __typename: 'ParentUnlock', token, expiresAt } },
});
const failure = (code: string, message: string, extensions: Record<string, unknown> = {}) => ({
  errors: [{ message, extensions: { code, ...extensions } }],
});

const pinBox = () => screen.getByLabelText('Parent PIN') as HTMLInputElement;
const enterPin = async (user: ReturnType<typeof userEvent.setup>, pin: string) => {
  await user.type(pinBox(), pin);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
};

afterEach(() => {
  vi.useRealTimers();
});

describe('the parent session store', () => {
  it('holds the unlock in memory and tells listeners when it changes', () => {
    const session = createParentSession();
    const seen: (string | undefined)[] = [];
    const stop = session.subscribe(() => seen.push(session.getToken()));
    expect(session.getToken()).toBeUndefined();
    session.set({ token: 'a', expiresAt: 1 });
    session.set(null);
    stop();
    session.set({ token: 'b', expiresAt: 1 });
    expect(seen).toEqual(['a', undefined]);
    expect(session.getToken()).toBe('b');
  });

  it('keeps the token out of web storage', () => {
    createParentSession().set({ token: 'secret-token', expiresAt: 1 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('secret-token');
  });
});

describe('the API client and the parent token', () => {
  it('sends the parent token in X-Parent-Token only while there is one', async () => {
    const session = createParentSession();
    const seen: (string | null)[] = [];
    const fetch = (async (_url: unknown, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get('x-parent-token'));
      return new Response(JSON.stringify(ME), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const client = createApolloClient({ getAccessToken: async () => 'tok', getParentToken: session.getToken, fetch });
    const { MeDocument: query } = await import('../src/queries.generated.ts');
    await client.query({ query, fetchPolicy: 'network-only' });
    session.set({ token: 'p-1', expiresAt: Date.now() + 1000 });
    await client.query({ query, fetchPolicy: 'network-only' });
    session.set(null);
    await client.query({ query, fetchPolicy: 'network-only' });
    expect(seen).toEqual([null, 'p-1', null]);
  });

  it('still sends the bearer token alongside the parent token', async () => {
    const session = createParentSession();
    session.set({ token: 'p-1', expiresAt: Date.now() + 1000 });
    const api = fakeApi({ Me: ME });
    const client = createApolloClient({
      getAccessToken: async () => 'tok',
      getParentToken: session.getToken,
      fetch: api.fetch,
    });
    const { MeDocument: query } = await import('../src/queries.generated.ts');
    await client.query({ query });
    expect(api.calls[0]!.authorization).toBe('Bearer tok');
  });
});

describe('the PIN screen at /settings', () => {
  it('asks for the PIN, and shows nothing of the settings until it is right', async () => {
    renderSettings({});
    expect(screen.getByRole('heading', { name: 'Parents only' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
    expect(pinBox().type).toBe('password');
  });

  it('draws and asks for nothing from Settings after a refused PIN', async () => {
    signedIn.email = 'pat@example.com';
    onTestFinished(() => void (signedIn.email = undefined));
    const refusal = failure('PIN_INCORRECT', 'Incorrect PIN', { attemptsRemaining: 4 });
    const { api } = renderSettings({ UnlockParent: refusal });
    await enterPin(userEvent.setup(), '1234');
    await screen.findByRole('alert');
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Parents only']);
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(api.calls.map((call) => call.operationName)).toEqual(['UnlockParent']);
  });

  it('puts Lock after the Settings heading', async () => {
    renderSettings({ UnlockParent: unlockReply() });
    await enterPin(userEvent.setup(), '1234');
    const heading = await screen.findByRole('heading', { name: 'Settings' });
    const lockButton = screen.getByRole('button', { name: 'Lock' });
    expect(heading.compareDocumentPosition(lockButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('unlocks with the right PIN, shows the settings, and sends the PIN as typed', async () => {
    const { api, session } = renderSettings({ UnlockParent: unlockReply('parent-1') });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeTruthy();
    expect(api.variables[0]).toEqual({ pin: '1234' });
    expect(session.getToken()).toBe('parent-1');
    expect(screen.queryByLabelText('Parent PIN')).toBeNull();
  });

  it('names the signed-in adult at the top of the settings', async () => {
    signedIn.email = 'pat@example.com';
    renderSettings({ UnlockParent: unlockReply() });
    await enterPin(userEvent.setup(), '1234');
    expect(await screen.findByText('Signed in as pat@example.com')).toBeTruthy();
    signedIn.email = undefined;
  });

  it('leaves the line out when the session has no email', async () => {
    renderSettings({ UnlockParent: unlockReply() });
    await enterPin(userEvent.setup(), '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByText(/Signed in as/)).toBeNull();
  });

  it('stops taking digits after the eighth', async () => {
    renderSettings({});
    await userEvent.setup().type(pinBox(), '123456789');
    expect(pinBox().value).toBe('12345678');
  });

  it.each(['', '123', 'abcd', '12 34'])('does not send %j as a PIN', async (text) => {
    const { api } = renderSettings({});
    const user = userEvent.setup();
    if (text) await user.type(pinBox(), text);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The PIN is 4 to 8 digits');
    expect(api.calls).toEqual([]);
  });

  it('says how many tries are left after a wrong PIN, and empties the box', async () => {
    const { session } = renderSettings({
      UnlockParent: [
        failure('PIN_INCORRECT', 'Incorrect PIN', { attemptsRemaining: 4 }),
        failure('PIN_INCORRECT', 'Incorrect PIN', { attemptsRemaining: 1 }),
      ],
    });
    const user = userEvent.setup();
    await enterPin(user, '0000');
    expect((await screen.findByRole('alert')).textContent).toBe('Incorrect PIN. 4 tries left');
    expect(pinBox().value).toBe('');
    await enterPin(user, '0001');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Incorrect PIN. 1 try left'));
    expect(session.getToken()).toBeUndefined();
  });

  const lockedMessage = async (now: Date, retryAt: Date) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(now);
    renderSettings({ UnlockParent: failure('PIN_LOCKED', 'locked', { retryAt: retryAt.toISOString() }) });
    await enterPin(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }), '1234');
    return (await screen.findByRole('alert')).textContent;
  };

  it('says when to try again if the lockout ends later today', async () => {
    const text = await lockedMessage(new Date(2026, 10, 10, 12, 0), new Date(2026, 10, 10, 15, 45));
    expect(text).toMatch(/^Too many wrong PINs\. Try again at 0?3:45.PM\.$/);
  });

  it('says tomorrow if the lockout ends after midnight', async () => {
    const text = await lockedMessage(new Date(2026, 11, 31, 23, 0), new Date(2027, 0, 1, 1, 15));
    expect(text).toMatch(/^Too many wrong PINs\. Try again tomorrow at 0?1:15.AM\.$/);
  });

  it('writes the lockout time in US English when the browser’s language is not', async () => {
    const toLocaleTimeString = Date.prototype.toLocaleTimeString;
    const germanByDefault = vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (
      this: Date,
      language,
      options,
    ) {
      const namesNoLanguage = String(language ?? '') === '';
      return toLocaleTimeString.call(this, namesNoLanguage ? 'de-DE' : language, options);
    });
    onTestFinished(() => germanByDefault.mockRestore());

    const text = await lockedMessage(new Date(2026, 10, 10, 12, 0), new Date(2026, 10, 10, 15, 45));
    expect(text).toMatch(/^Too many wrong PINs\. Try again at 3:45\sPM\.$/);
  });

  it('says to try again later when a lockout has no time', async () => {
    renderSettings({ UnlockParent: failure('PIN_LOCKED', 'locked') });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    expect((await screen.findByRole('alert')).textContent).toBe('Too many wrong PINs. Try again later.');
  });

  it('shows any other failure as a fault and stays locked', async () => {
    const { session } = renderSettings({ UnlockParent: failure('INTERNAL_SERVER_ERROR', 'boom') });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong: boom');
    expect(session.getToken()).toBeUndefined();
  });

  it('locks again on the Lock button, and asks for the PIN once more', async () => {
    const { session } = renderSettings({ UnlockParent: unlockReply() });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    expect(await screen.findByRole('heading', { name: 'Parents only' })).toBeTruthy();
    expect(session.getToken()).toBeUndefined();
  });
});

describe('keeping the unlock short', () => {
  it('locks when the token runs out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { session } = renderSettings({ UnlockParent: unlockReply('p', new Date(Date.now() + 60_000).toISOString()) });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(59_000));
    expect(session.getToken()).toBe('p');
    act(() => void vi.advanceTimersByTime(2_000));
    await screen.findByRole('heading', { name: 'Parents only' });
    expect(session.getToken()).toBeUndefined();
  });

  it('locks when the tab is hidden', async () => {
    const { session } = renderSettings({ UnlockParent: unlockReply() });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await screen.findByRole('heading', { name: 'Parents only' });
    expect(session.getToken()).toBeUndefined();
    state.mockRestore();
  });

  it('stays unlocked when the tab is shown again', async () => {
    const { session } = renderSettings({ UnlockParent: unlockReply() });
    const user = userEvent.setup();
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(session.getToken()).toBe('parent-1');
    state.mockRestore();
  });

  it('renews the token on activity once it is half a minute old, and uses the new one', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, session } = renderSettings({
      UnlockParent: unlockReply('first'),
      RenewParentUnlock: renewReply('second'),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    // Too soon: no renewal.
    await user.click(document.body);
    expect(parentCalls(api)).toEqual(['UnlockParent']);
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await waitFor(() => expect(session.getToken()).toBe('second'));
    expect(parentCalls(api)).toEqual(['UnlockParent', 'RenewParentUnlock']);
  });

  it('renews once for a burst of activity, not once per click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, session } = renderSettings({
      UnlockParent: unlockReply('first'),
      RenewParentUnlock: renewReply('second'),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await user.click(document.body);
    await user.click(document.body);
    await waitFor(() => expect(session.getToken()).toBe('second'));
    expect(api.calls.filter((c) => c.operationName === 'RenewParentUnlock')).toHaveLength(1);
  });

  it('does not ask again while a renewal is still on its way', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const { api, session } = renderSettings({ UnlockParent: unlockReply('first'), RenewParentUnlock: () => held });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await user.click(document.body);
    await user.click(document.body);
    expect(api.calls.filter((c) => c.operationName === 'RenewParentUnlock')).toHaveLength(1);
    release(renewReply('second'));
    await waitFor(() => expect(session.getToken()).toBe('second'));
  });

  it('locks when a renewal is refused, because the token is spent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { session } = renderSettings({
      UnlockParent: unlockReply('first'),
      RenewParentUnlock: failure('FORBIDDEN', 'Not authorized'),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await screen.findByRole('heading', { name: 'Parents only' });
    expect(session.getToken()).toBeUndefined();
  });

  it('asks for the PIN again, with no error, when the unlock has expired', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { session } = renderSettings({
      UnlockParent: unlockReply('first'),
      RenewParentUnlock: failure('UNLOCK_EXPIRED', 'Parent unlock expired. Enter the PIN again.'),
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await screen.findByRole('heading', { name: 'Parents only' });
    expect(session.getToken()).toBeUndefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays locked when the lock comes while a renewal is still out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const { session } = renderSettings({ UnlockParent: unlockReply('first'), RenewParentUnlock: () => held });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    act(() => void vi.advanceTimersByTime(31_000));
    await user.click(document.body);
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    await screen.findByRole('heading', { name: 'Parents only' });
    release(renewReply('late'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(session.getToken()).toBeUndefined();
  });
});

describe('where focus goes on the PIN screen', () => {
  const heading = (name: string) => screen.getByRole('heading', { name });
  const unlockButton = () => screen.getByRole('button', { name: 'Unlock' });
  const backLink = () => screen.getByRole('link', { name: 'Back to who’s reading' });

  const unlockSettings = async (user = userEvent.setup(), expiresAt = new Date(Date.now() + 120_000).toISOString()) => {
    renderSettings({ UnlockParent: unlockReply('p', expiresAt) });
    await enterPin(user, '1234');
    await screen.findByRole('heading', { name: 'Settings' });
    return user;
  };
  const hideTab = () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    onTestFinished(() => state.mockRestore());
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  const heldCheck = () => {
    let release!: (reply: unknown) => void;
    const reply = new Promise((resolve) => (release = resolve));
    const rendered = renderSettings({ UnlockParent: () => reply });
    return { ...rendered, answer: (value: unknown) => act(async () => release(value)) };
  };
  const wrongPin = failure('PIN_INCORRECT', 'Incorrect PIN', { attemptsRemaining: 4 });

  it('is left alone when the page first opens', () => {
    renderSettings({});
    expect(document.activeElement).toBe(document.body);
  });

  it('is on the Settings heading, at the top of the page, after a right PIN', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo');
    onTestFinished(() => scrollTo.mockRestore());
    await unlockSettings();
    expect(document.activeElement).toBe(heading('Settings'));
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('is on the "Parents only" heading after Lock', async () => {
    const user = await unlockSettings();
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    expect(document.activeElement).toBe(heading('Parents only'));
  });

  it('follows to the heading when a hidden tab locks Settings from under it', async () => {
    await unlockSettings();
    screen.getByRole('button', { name: 'Lock' }).focus();
    hideTab();
    expect(document.activeElement).toBe(heading('Parents only'));
  });

  it('goes to the heading when the unlock runs out and it was on nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await unlockSettings(userEvent.setup({ advanceTimers: vi.advanceTimersByTime }));
    (document.activeElement as HTMLElement).blur();
    act(() => void vi.advanceTimersByTime(121_000));
    expect(document.activeElement).toBe(heading('Parents only'));
  });

  it('stays outside Settings when Settings locks by itself', async () => {
    await unlockSettings();
    backLink().focus();
    hideTab();
    expect(document.activeElement).toBe(backLink());
  });

  it.each([
    ['a wrong PIN', '1234', wrongPin],
    ['a lockout', '1234', failure('PIN_LOCKED', 'locked')],
    ['a failed request', '1234', failure('INTERNAL_SERVER_ERROR', 'boom')],
    ['a malformed PIN', '12', wrongPin],
  ])('is in the PIN box after %s', async (_name, pin, reply) => {
    renderSettings({ UnlockParent: reply });
    await enterPin(userEvent.setup(), pin);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(pinBox());
  });

  it('stays where they moved it while a wrong PIN is checked', async () => {
    const { answer } = heldCheck();
    await enterPin(userEvent.setup(), '1234');
    backLink().focus();
    await answer(wrongPin);
    expect(document.activeElement).toBe(backLink());
  });

  it('stays where they moved it while a right PIN is checked', async () => {
    const { answer } = heldCheck();
    await enterPin(userEvent.setup(), '1234');
    backLink().focus();
    await answer(unlockReply());
    expect(heading('Settings')).toBeTruthy();
    expect(document.activeElement).toBe(backLink());
  });

  it('does not disable the Unlock button while the PIN is checked', async () => {
    heldCheck();
    await enterPin(userEvent.setup(), '1234');
    expect(unlockButton().hasAttribute('disabled')).toBe(false);
    expect(unlockButton().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(unlockButton());
  });

  it('sends one PIN for a second press or Enter while the check is out', async () => {
    const { api } = heldCheck();
    const user = userEvent.setup();
    await enterPin(user, '1234');
    await user.click(unlockButton());
    await user.type(pinBox(), '{Enter}');
    expect(parentCalls(api)).toEqual(['UnlockParent']);
  });

  it('sends one PIN for two submits before the wait is drawn', async () => {
    const { api } = heldCheck();
    await userEvent.setup().type(pinBox(), '1234');
    const form = pinBox().closest('form')!;
    await act(async () => {
      form.requestSubmit();
      form.requestSubmit();
    });
    expect(parentCalls(api)).toEqual(['UnlockParent']);
  });
});

describe('getting to the screen', () => {
  it('links to /settings from the profile picker', async () => {
    const api = fakeApi({
      Me: ME,
      Family: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
    });
    const session = createParentSession();
    const client = createApolloClient({
      getAccessToken: async () => 'tok',
      getParentToken: session.getToken,
      fetch: api.fetch,
    });
    const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/'] });
    render(
      <ApolloProvider client={client}>
        <ParentSessionProvider session={session}>
          <RouterProvider router={router} />
        </ParentSessionProvider>
      </ApolloProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Parent settings' }));
    expect(await screen.findByRole('heading', { name: 'Parents only' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to who’s reading' }).getAttribute('href')).toBe('/');
  });
});
