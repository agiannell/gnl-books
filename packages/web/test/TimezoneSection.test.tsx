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

const zone = (timezone: string) => ({ data: { family: { __typename: 'Family', id: 'f-1', timezone } } });
const saved = (timezone: string) => ({ data: { setTimezone: { __typename: 'Family', id: 'f-1', timezone } } });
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
    SettingsJoinRequests: { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } },
    SettingsAdults: { data: { family: { __typename: 'Family', id: 'f-1', adults: [] } } },
    RenewParentUnlock: renewed,
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 3_600_000 });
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
  return Object.assign(api, { client });
};

type Section = ReturnType<typeof within>;
const section = async () => within(await screen.findByRole('region', { name: 'Time zone' }));
const current = (s: Section) => s.getByText(/^Set to /).textContent;
const loaded = async () => {
  const s = await section();
  await s.findByText(/^Set to /);
  return s;
};
const searchBox = (s: Section) => s.getByRole('searchbox', { name: /Find a time zone/ }) as HTMLInputElement;
const matches = (s: Section) => s.queryAllByRole('listitem').map((item: HTMLElement) => item.textContent);
const match = (s: Section, name: string) => s.getByRole('button', { name });
const count = (s: Section) => s.getByRole('status').textContent;
const saveButton = (s: Section) => s.getByRole('button', { name: /^Save time zone/ }) as HTMLButtonElement;
const sent = (api: ReturnType<typeof fakeApi>) =>
  api.calls.flatMap((call, i) => (call.operationName === 'SetTimezone' ? [api.variables[i]] : []));
const calls = (api: ReturnType<typeof fakeApi>, name: string) =>
  api.calls.filter((c) => c.operationName === name).length;

async function choose(user: ReturnType<typeof userEvent.setup>, s: Section, query: string, name: string) {
  await user.type(searchBox(s), query);
  await user.click(match(s, name));
}

const answer = (s: Section, name: 'Change it' | 'Keep it') => s.getByRole('button', { name });

async function saveZone(user: ReturnType<typeof userEvent.setup>, s: Section) {
  await user.click(saveButton(s));
  await user.click(answer(s, 'Change it'));
}

function deviceReports(timeZone: string) {
  const real = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...real.call(this), timeZone };
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the time zone section of the settings', () => {
  it('says what is set in words, with the time there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-15T22:42:00Z'));
    renderSettings({ SettingsTimezone: zone('America/Denver') });
    expect(current(await loaded())).toBe('Set to Denver (Mountain Time), now 3:42 PM');
  });

  it('keeps the time current while the page is open, outside anything announced', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-01-15T22:42:00Z'));
    renderSettings({ SettingsTimezone: zone('America/Denver') });
    const s = await loaded();
    fireEvent.change(searchBox(s), { target: { value: 'denver' } });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(current(s)).toContain('3:43 PM');
    expect(matches(s)).toEqual(['Denver America3:43 PM']);
    expect(count(s)).toBe('1 match');
    expect(s.getByText(/^Set to /).closest('[role="status"], [aria-live]')).toBeNull();
  });

  it('says that changing the zone leaves saved dates alone', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    expect(await (await section()).findByText(/does\s+not change dates already saved/)).toBeTruthy();
  });

  it('shows no matches until something is typed', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const s = await loaded();
    expect(matches(s)).toEqual([]);
    expect(count(s)).toBe('');
  });

  it('announces how many match', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await user.type(searchBox(s), 'pacific time');
    expect(count(s)).toBe('5 matches');
    expect(matches(s)).toHaveLength(5);
  });

  it('shows at most 8 matches and says to keep typing', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await user.type(searchBox(s), 'europe');
    expect(matches(s)).toHaveLength(8);
    expect(count(s)).toMatch(/^\d+ matches, showing 8\. Keep typing/);
  });

  it('suggests a city or a region when nothing matches', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await user.type(searchBox(s), 'Springfield');
    expect(count(s)).toBe('No matches. Try a large city nearby, or a region such as Europe.');
  });

  it('describes each match by its time and names it without', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await user.type(searchBox(s), 'tokyo');
    const described = match(s, 'Tokyo Asia').getAttribute('aria-describedby')!;
    expect(document.getElementById(described)!.textContent).toMatch(/^\d{1,2}:\d\d [AP]M$/);
  });

  it('does not save a choice until asked, and names it on the button', async () => {
    const api = renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    expect(saveButton(s).disabled).toBe(true);
    await choose(user, s, 'paris', 'Paris Europe');
    expect(saveButton(s).textContent).toBe('Save time zone: Paris');
    expect(saveButton(s).disabled).toBe(false);
    expect(current(s)).toContain('Chicago');
    expect(sent(api)).toEqual([]);
  });

  it('closes the search after a choice and moves to the save button', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    expect(searchBox(s).value).toBe('');
    expect(matches(s)).toEqual([]);
    expect(document.activeElement).toBe(saveButton(s));
  });

  it('moves to the saved zone when the saved zone is chosen', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'chicago', 'Chicago America');
    expect(saveButton(s).disabled).toBe(true);
    expect(document.activeElement).toBe(s.getByText(/^Set to /));
  });

  it('can be searched and chosen with the keyboard, and Enter in the box saves nothing', async () => {
    const api = renderSettings({
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
      SetTimezone: saved('Europe/Paris'),
    });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    searchBox(s).focus();
    await user.keyboard('tokyo{Enter}');
    expect(sent(api)).toEqual([]);
    await user.tab();
    expect(document.activeElement).toBe(match(s, 'Tokyo Asia'));
    await user.keyboard('{Enter}');
    expect(saveButton(s).textContent).toBe('Save time zone: Tokyo');
  });

  it('saves the chosen zone, then shows it as the saved one and moves to it', async () => {
    const api = renderSettings({
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
      SetTimezone: saved('Europe/Paris'),
    });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    await waitFor(() => expect(current(s)).toContain('Paris (Central European Time)'));
    await waitFor(() => expect(document.activeElement).toBe(s.getByText(/^Set to /)));
    expect(saveButton(s).textContent).toBe('Save time zone');
    expect(saveButton(s).disabled).toBe(true);
    expect(sent(api)).toEqual([{ timezone: 'Europe/Paris' }]);
    expect(calls(api, 'SettingsTimezone')).toBe(2);
  });

  it('can be set to UTC', async () => {
    const api = renderSettings({ SettingsTimezone: [zone('America/Chicago'), zone('UTC')], SetTimezone: saved('UTC') });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'utc', 'UTC');
    await saveZone(user, s);
    await waitFor(() => expect(sent(api)).toEqual([{ timezone: 'UTC' }]));
  });

  it('shows the API’s reason, keeps the choice and the focus, and leaves the saved zone alone', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago'), SetTimezone: failure('Time zone not recognized') });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    expect((await s.findByRole('alert')).textContent).toBe('Time zone not recognized');
    expect(saveButton(s).textContent).toBe('Save time zone: Paris');
    expect(document.activeElement).toBe(answer(s, 'Change it'));
    expect(current(s)).toContain('Chicago');
  });

  it('clears an earlier failure once a save works', async () => {
    renderSettings({
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
      SetTimezone: [failure('nope'), saved('Europe/Paris')],
    });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    await s.findByRole('alert');
    await user.click(answer(s, 'Change it'));
    await waitFor(() => expect(s.queryByRole('alert')).toBeNull());
  });

  it('sends one save however often the button is pressed', async () => {
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const api = renderSettings({
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
      SetTimezone: () => held,
    });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    await waitFor(() => expect(saveButton(s).getAttribute('aria-disabled')).toBe('true'));
    await user.click(answer(s, 'Change it'));
    await user.click(saveButton(s));
    release(saved('Europe/Paris'));
    await waitFor(() => expect(current(s)).toContain('Paris'));
    expect(sent(api)).toHaveLength(1);
  });

  it('looks disabled while saving', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago'), SetTimezone: () => new Promise(() => {}) });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    expect(saveButton(s).hasAttribute('data-disabled')).toBe(false);
    await saveZone(user, s);
    await waitFor(() => expect(saveButton(s).hasAttribute('data-disabled')).toBe(true));
  });

  it('keeps a zone picked while an earlier one is being saved', async () => {
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    renderSettings({ SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')], SetTimezone: () => held });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    await choose(user, s, 'tokyo', 'Tokyo Asia');
    release(saved('Europe/Paris'));
    await waitFor(() => expect(current(s)).toContain('Paris'));
    await waitFor(() => expect(saveButton(s).hasAttribute('data-disabled')).toBe(false));
    expect(saveButton(s).textContent).toBe('Save time zone: Tokyo');
    expect(document.activeElement).toBe(saveButton(s));
  });

  it('can be left while a save is on its way', async () => {
    let release: (value: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    renderSettings({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
      SettingsTimezone: zone('America/Chicago'),
      SetTimezone: () => held,
    });
    const user = userEvent.setup();
    const s = await loaded();
    await choose(user, s, 'paris', 'Paris Europe');
    await saveZone(user, s);
    await user.click(screen.getByRole('link', { name: 'Back to who’s reading' }));
    await screen.findByRole('link', { name: 'Parent settings' });
    // Vitest fails the run on an error thrown after the reply, which this waits for.
    await act(async () => {
      release(saved('Europe/Paris'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  });

  describe('asking before the zone is changed', () => {
    const QUESTION =
      'Change the time zone from Chicago (Central Time) to Paris (Central European Time)? Dates already saved don’t change.';
    const question = (s: Section) => s.queryByRole('group');
    const ask = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderSettings({
        SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
        SetTimezone: saved('Europe/Paris'),
        ...handlers,
      });
      const user = userEvent.setup();
      const s = await loaded();
      await choose(user, s, 'paris', 'Paris Europe');
      await user.click(saveButton(s));
      return { api, user, s };
    };

    it('names both zones and takes focus, saving nothing yet', async () => {
      const { api, s } = await ask();
      expect(document.activeElement).toBe(s.getByRole('group', { name: QUESTION }));
      expect(saveButton(s).getAttribute('aria-expanded')).toBe('true');
      expect(sent(api)).toEqual([]);
    });

    it('returns to the button on “Keep it”, keeping the choice', async () => {
      const { api, user, s } = await ask();
      await user.click(answer(s, 'Keep it'));
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(saveButton(s));
      expect(saveButton(s).textContent).toBe('Save time zone: Paris');
      expect(sent(api)).toEqual([]);
    });

    it('closes on a second press of the button, saving nothing', async () => {
      const { api, user, s } = await ask();
      await user.click(saveButton(s));
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(saveButton(s));
      expect(sent(api)).toEqual([]);
    });

    it('saves nothing on a double press', async () => {
      const api = renderSettings({ SettingsTimezone: zone('America/Chicago') });
      const user = userEvent.setup();
      const s = await loaded();
      await choose(user, s, 'paris', 'Paris Europe');
      await user.dblClick(saveButton(s));
      expect(sent(api)).toEqual([]);
    });

    it('is not answered by a second Enter', async () => {
      const api = renderSettings({ SettingsTimezone: zone('America/Chicago') });
      const user = userEvent.setup();
      const s = await loaded();
      await choose(user, s, 'paris', 'Paris Europe');
      await user.keyboard('{Enter}{Enter}');
      expect(question(s)).not.toBeNull();
      expect(sent(api)).toEqual([]);
    });

    it('closes when the reader types in the search box, which keeps the focus', async () => {
      const { user, s } = await ask();
      await user.type(searchBox(s), 't');
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(searchBox(s));
    });

    it.each(['Keep it', 'a second press of the button'])('drops the refusal on %s', async (way) => {
      const { user, s } = await ask({ SetTimezone: failure('Time zone not recognized') });
      await user.click(answer(s, 'Change it'));
      await s.findByRole('alert');
      await user.click(way === 'Keep it' ? answer(s, 'Keep it') : saveButton(s));
      expect(s.queryByRole('alert')).toBeNull();
    });

    it('closes when another place is chosen, and stays closed on choosing the first again', async () => {
      const { user, s } = await ask();
      await choose(user, s, 'tokyo', 'Tokyo Asia');
      expect(question(s)).toBeNull();
      await choose(user, s, 'paris', 'Paris Europe');
      expect(question(s)).toBeNull();
    });

    it('closes when the saved zone changes elsewhere, and returns to the button', async () => {
      const api = renderSettings({
        Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
        SettingsTimezone: [zone('America/Chicago'), zone('Asia/Tokyo')],
      });
      const user = userEvent.setup();
      const s = await loaded();
      await choose(user, s, 'paris', 'Paris Europe');
      await user.click(saveButton(s));
      await act(() => api.client.refetchQueries({ include: ['SettingsTimezone'] }));
      await waitFor(() => expect(question(s)).toBeNull());
      expect(document.activeElement).toBe(saveButton(s));
    });
  });

  it('shows a saved zone this browser does not know, without a time', async () => {
    renderSettings({ SettingsTimezone: zone('Etc/Brand_New_Zone') });
    expect(current(await loaded())).toBe('Set to Brand New Zone');
  });

  it('asks again each time the settings open, and follows a zone someone else changed', async () => {
    const api = renderSettings({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
    });
    const user = userEvent.setup();
    await loaded();
    await user.click(screen.getByRole('link', { name: 'Back to who’s reading' }));
    await user.click(await screen.findByRole('link', { name: 'Parent settings' }));
    // It shows what it saw before, then what the API says now.
    const again = await loaded();
    await waitFor(() => expect(current(again)).toContain('Paris'));
    expect(calls(api, 'SettingsTimezone')).toBe(2);
  });

  it('keeps the search box where it was when the matches change', async () => {
    renderSettings({ SettingsTimezone: zone('America/Chicago') });
    const s = await loaded();
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(searchBox(s), 'getBoundingClientRect')
      .mockReturnValue({ top: 300 } as DOMRect)
      .mockReturnValueOnce({ top: 100 } as DOMRect);
    fireEvent.change(searchBox(s), { target: { value: 'paris' } });
    expect(scrollBy).toHaveBeenCalledWith(0, 200);
  });

  it('does not scroll the page on saving a zone chosen with the search box empty', async () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    renderSettings({
      SettingsTimezone: [zone('America/Chicago'), zone('Asia/Tokyo')],
      SetTimezone: saved('Asia/Tokyo'),
    });
    const user = userEvent.setup();
    const s = await loaded();
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(searchBox(s), 'getBoundingClientRect')
      .mockReturnValue({ top: 300 } as DOMRect)
      .mockReturnValueOnce({ top: 100 } as DOMRect);
    await user.click(s.getByRole('button', { name: 'Use Tokyo' }));
    await saveZone(user, s);
    await waitFor(() => expect(current(s)).toContain('Tokyo'));
    expect(scrollBy).not.toHaveBeenCalled();
  });

  describe('this device’s zone', () => {
    it('is not offered when this browser has no such zone in its list', async () => {
      // Valid for the system clock, but not one of the named zones the search lists.
      vi.stubEnv('TZ', 'Etc/GMT+4');
      renderSettings({ SettingsTimezone: zone('America/Chicago') });
      const s = await loaded();
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Etc/GMT+4');
      expect(s.queryByText(/This device is set to/)).toBeNull();
    });

    it('is offered before the search box when it differs, and choosing it does not save', async () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      const api = renderSettings({ SettingsTimezone: zone('America/Chicago') });
      const user = userEvent.setup();
      const s = await loaded();
      expect(s.getByText(/This device is set to/).textContent).toBe(
        'This device is set to Tokyo (Japan Standard Time).',
      );
      const use = s.getByRole('button', { name: 'Use Tokyo' });
      expect(use.compareDocumentPosition(searchBox(s)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await user.click(use);
      expect(saveButton(s).textContent).toBe('Save time zone: Tokyo');
      expect(document.activeElement).toBe(saveButton(s));
      expect(sent(api)).toEqual([]);
      expect(s.queryByText(/This device is set to/)).toBeNull();
    });

    it('is not mentioned when it is already the saved zone', async () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      renderSettings({ SettingsTimezone: zone('Asia/Tokyo') });
      const s = await loaded();
      expect(s.queryByText(/This device is set to/)).toBeNull();
    });

    it('is still not mentioned once another zone is chosen', async () => {
      vi.stubEnv('TZ', 'Asia/Tokyo');
      renderSettings({ SettingsTimezone: zone('Asia/Tokyo') });
      const user = userEvent.setup();
      const s = await loaded();
      await choose(user, s, 'paris', 'Paris Europe');
      expect(s.queryByText(/This device is set to/)).toBeNull();
    });

    it('counts as the saved zone when the browser gives the city its new name', async () => {
      deviceReports('Asia/Kolkata');
      renderSettings({ SettingsTimezone: zone('Asia/Calcutta') });
      const s = await loaded();
      expect(current(s)).toContain('Kolkata');
      expect(s.queryByText(/This device is set to/)).toBeNull();
    });

    it('is saved under the name the API takes', async () => {
      deviceReports('Europe/Kyiv');
      const api = renderSettings({
        SettingsTimezone: [zone('America/Chicago'), zone('Europe/Kiev')],
        SetTimezone: saved('Europe/Kiev'),
      });
      const user = userEvent.setup();
      const s = await loaded();
      await user.click(s.getByRole('button', { name: 'Use Kyiv' }));
      await saveZone(user, s);
      await waitFor(() => expect(sent(api)).toEqual([{ timezone: 'Europe/Kiev' }]));
    });
  });

  it('shows the API’s message when the zone cannot be loaded', async () => {
    renderSettings({ SettingsTimezone: failure('Not authorized') });
    const s = await section();
    expect((await s.findByRole('alert')).textContent).toContain('Not authorized');
    expect(s.queryByRole('searchbox')).toBeNull();
  });
});
