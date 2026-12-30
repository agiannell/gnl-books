import { ApolloProvider } from '@apollo/client/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const adult = (id: string, email: string | null, isYou = false) => ({ __typename: 'Adult', id, email, isYou });
const adults = (...items: ReturnType<typeof adult>[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', adults: items } },
});
const YOU = adult('a-1', 'pat@example.test', true);
const ALEX = adult('a-2', 'alex@example.test');
const removed = { data: { removeAdult: true } };
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const renewed = () => ({
  data: {
    renewParentUnlock: {
      __typename: 'ParentUnlock',
      token: 'parent',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  },
});

const renderSettings = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    SettingsProfiles: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
    SettingsGoals: { data: { family: { __typename: 'Family', id: 'f-1', today: '2026-06-15', profiles: [] } } },
    SettingsTimezone: { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } },
    SettingsJoinRequests: { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } },
    RenewParentUnlock: renewed,
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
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
  return { ...api, client };
};

const section = async () => within(await screen.findByRole('region', { name: 'Adults who can sign in' }));
const sent = (api: ReturnType<typeof fakeApi>, name: string) =>
  api.calls.flatMap((c, i) => (c.operationName === name ? [api.variables[i]] : []));

const OPEN_ALEX = 'Remove access for alex@example.test';
const OPEN_SAM = 'Remove access for sam@example.test';
const YES_ALEX = 'Yes, remove access: alex@example.test';
const YES_SAM = 'Yes, remove access: sam@example.test';
const KEEP_ALEX = 'Keep access: alex@example.test';
const SAM = adult('a-3', 'sam@example.test');

async function open(handlers: Parameters<typeof fakeApi>[0]) {
  const api = renderSettings({ SettingsAdults: adults(YOU, ALEX, SAM), ...handlers });
  const s = await section();
  await s.findByText('alex@example.test');
  const user = userEvent.setup();
  const button = (name: string) => s.getByRole<HTMLButtonElement>('button', { name });
  const press = (name: string) => user.click(button(name));
  return { api, s, user, button, press };
}

async function askToRemoveAlex(handlers: Parameters<typeof fakeApi>[0]) {
  const opened = await open(handlers);
  await opened.press(OPEN_ALEX);
  return opened;
}

const held = (reply: unknown) => {
  let release = () => {};
  const waiting = new Promise<unknown>((resolve) => (release = () => resolve(reply)));
  return { handler: () => waiting, release: () => release() };
};

const heading = (s: Awaited<ReturnType<typeof section>>) => s.getByRole('heading', { name: 'Adults who can sign in' });

describe('the adults section of the settings', () => {
  it('sits under the readers', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    await section();
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles.slice(0, 2)).toEqual(['Readers', 'Adults who can sign in']);
  });

  it('lists each account by email in the order sent, saying which is yours', async () => {
    renderSettings({ SettingsAdults: adults(ALEX, YOU) });
    const s = await section();
    await s.findByText('pat@example.test');
    const items = s.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['alex@example.testRemove access', 'pat@example.testYou']);
  });

  it('says so for an account with no stored email', async () => {
    renderSettings({ SettingsAdults: adults(YOU, adult('a-3', null)) });
    const s = await section();
    expect(await s.findByText('Email not known yet')).toBeTruthy();
  });

  it('says that removing an adult removes no reader or books', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    const s = await section();
    expect(s.getByText(/removing an adult here doesn’t remove a reader or any books/)).toBeTruthy();
  });

  it('offers no way to remove yourself', async () => {
    renderSettings({ SettingsAdults: adults(YOU) });
    const s = await section();
    await s.findByText('pat@example.test');
    expect(s.queryByRole('button')).toBeNull();
  });

  it('asks first, saying what it does, and focuses the question', async () => {
    const { api, s } = await askToRemoveAlex({ SettingsAdults: adults(YOU, ALEX) });
    const question = s.getByRole('group', { name: /Remove access for alex@example\.test\?/ });
    expect(question.textContent).toContain('They can no longer see your family.');
    expect(question.textContent).toContain(
      'Every computer or phone signed in as them loses access too, including one a child uses.',
    );
    expect(question.textContent).toContain('No reader and no book is deleted.');
    expect(document.activeElement).toBe(question);
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it('removes no one when access is kept, and returns focus to the button that asked', async () => {
    const { api, s, button, press } = await askToRemoveAlex({});
    await press(KEEP_ALEX);
    expect(s.queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(button(OPEN_ALEX));
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it('removes the account asked about, says so, and focuses the heading', async () => {
    const { api, s, press } = await askToRemoveAlex({
      SettingsAdults: [adults(YOU, ALEX), adults(YOU)],
      RemoveAdult: removed,
    });
    await press(YES_ALEX);
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-2' }]);
    expect(s.getByRole('status').textContent).toBe('Access removed');
    expect(document.activeElement).toBe(heading(s));
  });

  it('reloads the list when the account was already gone, keeping the reason on screen', async () => {
    const { s, press } = await askToRemoveAlex({
      SettingsAdults: [adults(YOU, ALEX), adults(YOU)],
      RemoveAdult: failure('Account not found', 'NOT_FOUND'),
    });
    await press(YES_ALEX);
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(s.getByRole('alert').textContent).toContain('Account not found');
    expect(s.queryByRole('group')).toBeNull();
    expect(s.queryByText('Access removed')).toBeNull();
    expect(document.activeElement).toBe(heading(s));
  });

  it('lists a newly approved adult without reopening the page', async () => {
    renderSettings({
      SettingsAdults: [adults(YOU), adults(YOU, ALEX)],
      SettingsJoinRequests: {
        data: {
          family: {
            __typename: 'Family',
            id: 'f-1',
            joinRequests: [
              {
                __typename: 'JoinRequest',
                id: 'r-1',
                email: 'alex@example.test',
                requestedAt: '2026-11-11T12:00:00.000Z',
              },
            ],
          },
        },
      },
      ApproveJoinRequest: { data: { approveJoinRequest: true } },
    });
    const s = await section();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Approve alex@example.test' }));
    await user.click(screen.getByRole('button', { name: 'Yes, let them in: alex@example.test' }));
    expect(await s.findByText('alex@example.test')).toBeTruthy();
  });
});

describe('a double press on “Remove access”', () => {
  it.each(['MouseLeft', 'TouchA'])('closes the question and sends nothing, by %s', async (key) => {
    const { api, s, user, button } = await open({});
    const press = { keys: `[${key}]`, target: button(OPEN_ALEX) };
    await user.pointer([press, press]);
    expect(s.queryByRole('group')).toBeNull();
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it.each(['{Enter}{Enter}', '{Enter} '])('answers nothing by keyboard, pressing “%s”', async (keys) => {
    const { api, s, user, button } = await open({});
    button(OPEN_ALEX).focus();
    await user.keyboard(keys);
    expect(s.getAllByRole('group')).toHaveLength(1);
    expect(sent(api, 'RemoveAdult')).toEqual([]);
  });

  it('scrolls nothing until half a second after the first press', async () => {
    const { button } = await open({});
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    vi.useFakeTimers();
    fireEvent.click(button(OPEN_ALEX));

    vi.advanceTimersByTime(499);
    expect(scroll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(scroll).toHaveBeenCalledOnce();
  });
});

describe('questions about removing adults', () => {
  it('keeps one adult’s question open when another’s opens', async () => {
    const { s, button, press } = await askToRemoveAlex({});
    await press(OPEN_SAM);
    expect(s.getAllByRole('group')).toHaveLength(2);
    expect(button(YES_ALEX)).not.toBe(button(YES_SAM));
  });

  it('keeps the pressed button where it was on screen', async () => {
    const { button, press } = await askToRemoveAlex({});
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(button(OPEN_SAM), 'getBoundingClientRect')
      .mockReturnValueOnce({ top: 300 } as DOMRect)
      .mockReturnValue({ top: 340 } as DOMRect);
    await press(OPEN_SAM);
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 40);
  });

  it.each([KEEP_ALEX, OPEN_ALEX])('ignores another “yes” just after “%s” moves it up', async (closer) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    const { api, press } = await askToRemoveAlex({ RemoveAdult: removed });
    await press(OPEN_SAM);
    await press(closer);
    clock.mockReturnValue(499);
    await press(YES_SAM);
    expect(sent(api, 'RemoveAdult')).toEqual([]);

    clock.mockReturnValue(500);
    await press(YES_SAM);
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-3' }]);
  });

  it('closes the other questions after a removal, so no “yes” can move under a second press', async () => {
    const { s, press } = await open({
      SettingsAdults: [adults(YOU, ALEX, SAM), adults(YOU, SAM)],
      RemoveAdult: removed,
    });
    await press(OPEN_SAM);
    await press(OPEN_ALEX);
    await press(YES_ALEX);
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(s.queryByRole('group')).toBeNull();
  });

  it('sends one request when “yes” is pressed twice', async () => {
    const reply = held(removed);
    const { api, s, user, button } = await askToRemoveAlex({ RemoveAdult: reply.handler });
    await user.dblClick(button(YES_ALEX));
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-2' }]);
    reply.release();
    await s.findByText('Access removed');
  });

  it('sends no other removal while one is on its way', async () => {
    const reply = held(removed);
    const { api, s, button, press } = await askToRemoveAlex({ RemoveAdult: reply.handler });
    await press(OPEN_SAM);
    await press(YES_ALEX);
    await press(YES_SAM);
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-2' }]);
    expect(button(OPEN_SAM).disabled).toBe(false);
    expect(button(OPEN_SAM).getAttribute('aria-disabled')).toBe('true');
    reply.release();
    await s.findByText('Access removed');
  });

  it('opens and closes nothing while a removal is on its way', async () => {
    const reply = held(removed);
    const { s, press } = await askToRemoveAlex({ RemoveAdult: reply.handler });
    await press(YES_ALEX);
    await press(OPEN_ALEX);
    await press(OPEN_SAM);
    expect(s.getAllByRole('group')).toEqual([s.getByRole('group', { name: /^Remove access for alex@/ })]);
    reply.release();
    await s.findByText('Access removed');
  });

  it('closes a question whose row a reload takes, and keeps the focus on the page', async () => {
    const { api, s } = await askToRemoveAlex({ SettingsAdults: [adults(YOU, ALEX, SAM), adults(YOU, SAM)] });
    await act(() => api.client.refetchQueries({ include: 'active' }));
    await waitFor(() => expect(s.queryByRole('group')).toBeNull());
    expect(document.activeElement).toBe(heading(s));
  });
});

describe('a removal that fails', () => {
  const offline = () => {
    throw new TypeError('Failed to fetch');
  };

  it('keeps the row, the question and the focus, with the reason in that row', async () => {
    const { api, s, button, press } = await askToRemoveAlex({ RemoveAdult: offline });
    await press(YES_ALEX);
    const alert = await s.findByRole('alert');
    expect(alert.textContent).toContain('Couldn’t reach the server');
    expect(button(OPEN_ALEX).closest('li')!.contains(alert)).toBe(true);
    expect(document.activeElement).toBe(button(YES_ALEX));
    expect(sent(api, 'SettingsAdults')).toHaveLength(1);
  });

  it('scrolls the reason into sight', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    const { s, press } = await askToRemoveAlex({ RemoveAdult: offline });
    await press(YES_ALEX);
    const alert = await s.findByRole('alert');
    expect(scroll.mock.contexts.some((element) => (element as HTMLElement).contains(alert))).toBe(true);
  });

  it.each([KEEP_ALEX, OPEN_ALEX])('drops the reason when “%s” closes the question', async (closer) => {
    const { s, press } = await askToRemoveAlex({ RemoveAdult: offline });
    await press(YES_ALEX);
    await s.findByRole('alert');
    await press(closer);
    expect(s.queryByRole('alert')).toBeNull();
  });

  it('sends nothing and keeps the focus while a gone account’s list reloads', async () => {
    const reload = held(adults(YOU, SAM));
    const { api, s, button, press } = await open({
      SettingsAdults: [adults(YOU, ALEX, SAM), reload.handler],
      RemoveAdult: failure('Account not found', 'NOT_FOUND'),
    });
    await press(OPEN_SAM);
    await press(OPEN_ALEX);
    await press(YES_ALEX);
    await waitFor(() => expect(sent(api, 'SettingsAdults')).toHaveLength(2));

    await press(YES_ALEX);
    await press(YES_SAM);
    expect(sent(api, 'RemoveAdult')).toEqual([{ accountId: 'a-2' }]);
    expect(document.activeElement).toBe(button(YES_SAM));
    reload.release();
    await waitFor(() => expect(document.activeElement).toBe(heading(s)));
  });

  it('keeps a gone account and its question when the list fails to reload', async () => {
    const { s, button, press } = await askToRemoveAlex({
      SettingsAdults: [adults(YOU, ALEX, SAM), failure('Not authorized')],
      RemoveAdult: failure('Account not found', 'NOT_FOUND'),
    });
    await press(YES_ALEX);
    await s.findByText('Account not found');
    expect(button(OPEN_ALEX).closest('li')!.textContent).toContain('Account not found');
    expect(button(YES_ALEX)).toBeTruthy();
  });
});
