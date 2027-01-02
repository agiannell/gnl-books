import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const renewed = () => ({
  data: {
    renewParentUnlock: {
      __typename: 'ParentUnlock',
      token: 'parent',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  },
});

const reader = (id: string, name: string) => ({
  __typename: 'Profile',
  id,
  name,
  emoji: null,
  color: null,
  isParent: false,
});
const PAT = reader('p-1', 'Pat');
const SAM = reader('p-2', 'Sam');
const readers = { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [PAT, SAM] } } };

const goal = (year: number, target: number, booksRead = 0) => ({ __typename: 'ReadingGoal', year, target, booksRead });
const goals = (pat: unknown, sam: unknown = null, today = `${thisYear}-06-15`) => ({
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      today,
      profiles: [
        { __typename: 'Profile', id: 'p-1', name: 'Pat', goal: pat },
        { __typename: 'Profile', id: 'p-2', name: 'Sam', goal: sam },
      ],
    },
  },
});
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });

const renderSettings = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    SettingsProfiles: readers,
    SettingsTimezone: { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } },
    SettingsJoinRequests: { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } },
    SettingsAdults: { data: { family: { __typename: 'Family', id: 'f-1', adults: [] } } },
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
  return Object.assign(api, { client });
};

const section = async () => within(await screen.findByRole('region', { name: 'Reading goals' }));
// A reader's name is bold and the rest is plain text, so match the whole list item.
const row = (text: RegExp) => (_content: string, element: Element | null) =>
  element?.tagName === 'LI' && text.test(element.textContent ?? '');
// The requests this section makes, in order, with their variables.
const goalCalls = (api: ReturnType<typeof fakeApi>) =>
  api.calls.flatMap((c, i) =>
    /Goal/.test(c.operationName) ? [{ name: c.operationName, variables: api.variables[i] }] : [],
  );
const thisYear = 2027;

describe('the goals section of the settings', () => {
  it('shows each reader’s goal for this year, and "no goal" for a reader without one', async () => {
    const api = renderSettings({ SettingsGoals: goals(goal(thisYear, 12, 3)) });
    const s = await section();
    expect(await s.findByText(row(/Pat:/))).toBeTruthy();
    const items = s.getAllByRole('listitem');
    expect(items[0]!.textContent).toContain(`Pat: 3 of 12 books read`);
    expect(items[1]!.textContent).toContain('Sam: no goal');
    expect(goalCalls(api)).toEqual([{ name: 'SettingsGoals', variables: { year: null } }]);
  });

  it('puts nothing but one list item per reader in the list', async () => {
    const family = goals(null);
    family.data.family.profiles.push({ __typename: 'Profile', id: 'p-3', name: 'Alex', goal: null });
    renderSettings({ SettingsGoals: family });
    const list = await (await section()).findByRole('list');
    expect(Array.from(list.children, (child) => child.tagName)).toEqual(['LI', 'LI', 'LI']);
  });

  it('says "book" for a target of one', async () => {
    renderSettings({ SettingsGoals: goals(goal(thisYear, 1, 0)) });
    expect(await (await section()).findByText(row(/Pat: 0 of 1 book read/))).toBeTruthy();
  });

  it('asks once for the readers and once for the goals on opening, with no repeats', async () => {
    const api = renderSettings({ SettingsGoals: goals(null) });
    await (await section()).findByText(row(/Sam: no goal/));
    await screen.findByRole('button', { name: 'Delete Pat' });
    // Both sections read the same family; each asking once means Apollo merged them rather than overwriting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.calls.filter((c) => c.operationName === 'SettingsProfiles')).toHaveLength(1);
    expect(api.calls.filter((c) => c.operationName === 'SettingsGoals')).toHaveLength(1);
  });

  describe('the year', () => {
    it('moves a year at a time and asks the API for that year’s goals', async () => {
      const api = renderSettings({
        SettingsGoals: [goals(goal(thisYear, 12)), goals(goal(thisYear - 1, 20, 20)), goals(null)],
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12 books read/));
      await user.click(s.getByRole('button', { name: 'Earlier year' }));
      expect(await s.findByText(row(/Pat: 20 of 20 books read/))).toBeTruthy();
      expect(s.getByText(String(thisYear - 1), { selector: 'strong' })).toBeTruthy();
      await user.click(s.getByRole('button', { name: 'Later year' }));
      await waitFor(() => expect(s.getByText(String(thisYear), { selector: 'strong' })).toBeTruthy());
      // Back on this year it asks again, rather than trusting what it saw earlier.
      await waitFor(() =>
        expect(goalCalls(api).map((c) => c.variables)).toEqual([
          { year: null },
          { year: thisYear - 1 },
          { year: thisYear },
        ]),
      );
      expect(await s.findByText(row(/Pat: no goal/))).toBeTruthy();
    });

    it('starts on the family’s year, whatever the browser’s clock says', async () => {
      renderSettings({ SettingsGoals: goals(null, null, '2031-01-01') });
      const s = await section();
      expect(await s.findByText('2031', { selector: 'strong' })).toBeTruthy();
      expect(s.getByLabelText('Books to read in 2031 for Pat')).toBeTruthy();
    });

    it('shows no year and keeps the arrows off until the family’s year is known', async () => {
      renderSettings({ SettingsGoals: () => new Promise(() => {}) });
      const s = await section();
      expect(s.queryByText(/^\d{4}$/)).toBeNull();
      expect((s.getByRole('button', { name: 'Earlier year' }) as HTMLButtonElement).disabled).toBe(true);
      expect((s.getByRole('button', { name: 'Later year' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('stops at the first and last year the API accepts', async () => {
      renderSettings({ SettingsGoals: goals(null, null, '2000-06-01') });
      const s = await section();
      await s.findByText('2000', { selector: 'strong' });
      expect((s.getByRole('button', { name: 'Earlier year' }) as HTMLButtonElement).disabled).toBe(true);
      expect((s.getByRole('button', { name: 'Later year' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('stops at the last year', async () => {
      renderSettings({ SettingsGoals: goals(null, null, '2100-06-01') });
      const s = await section();
      await s.findByText('2100', { selector: 'strong' });
      expect((s.getByRole('button', { name: 'Later year' }) as HTMLButtonElement).disabled).toBe(true);
      expect((s.getByRole('button', { name: 'Earlier year' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe('setting a goal', () => {
    it('sends the reader, the year and the target, then shows the new goal', async () => {
      const api = renderSettings({
        SettingsGoals: [goals(null), goals(goal(thisYear, 24, 2))],
        SetGoal: { data: { setGoal: goal(thisYear, 24, 2) } },
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      await user.type(s.getByLabelText(`Books to read in ${thisYear} for Pat`), ' 24 ');
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      expect(await s.findByText(row(/Pat: 2 of 24 books read/))).toBeTruthy();
      expect(goalCalls(api)[1]).toEqual({
        name: 'SetGoal',
        variables: { profileId: 'p-1', year: thisYear, target: 24 },
      });
      expect((s.getByLabelText(`Books to read in ${thisYear} for Pat`) as HTMLInputElement).value).toBe('24');
    });

    it('sets the goal for the reader whose button was pressed', async () => {
      const api = renderSettings({
        SettingsGoals: [goals(null, null), goals(null, goal(thisYear, 7))],
        SetGoal: { data: { setGoal: goal(thisYear, 7) } },
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Sam: no goal/));
      await user.type(s.getByLabelText(`Books to read in ${thisYear} for Sam`), '7');
      await user.click(s.getByRole('button', { name: 'Set goal for Sam' }));
      await s.findByText(row(/Sam: 0 of 7 books read/));
      expect(goalCalls(api)[1]).toEqual({
        name: 'SetGoal',
        variables: { profileId: 'p-2', year: thisYear, target: 7 },
      });
      expect(s.getByText(row(/Pat: no goal/))).toBeTruthy();
    });

    it('shows only the API’s reason when a corrected goal is refused after a "whole number" message', async () => {
      renderSettings({ SettingsGoals: goals(null), SetGoal: failure('Profile not found') });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      const box = s.getByLabelText(`Books to read in ${thisYear} for Pat`);
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      await s.findByText('The goal must be a whole number from 1 to 1000');
      await user.type(box, '12');
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      await s.findByText(/Profile not found/);
      expect(s.queryByText('The goal must be a whole number from 1 to 1000')).toBeNull();
    });

    it('starts each box with the reader’s saved target, and keeps the boxes apart', async () => {
      renderSettings({ SettingsGoals: goals(goal(thisYear, 12), goal(thisYear, 5)) });
      const user = userEvent.setup();
      const s = await section();
      const pat = (await s.findByLabelText(`Books to read in ${thisYear} for Pat`)) as HTMLInputElement;
      const sam = s.getByLabelText(`Books to read in ${thisYear} for Sam`) as HTMLInputElement;
      expect([pat.value, sam.value]).toEqual(['12', '5']);
      await user.type(pat, '0');
      expect([pat.value, sam.value]).toEqual(['120', '5']);
    });

    it.each(['', 'abc', '0', '1001', '-3', '1.5', '12 3'])('does not send %j as a goal', async (text) => {
      const api = renderSettings({ SettingsGoals: goals(null) });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      if (text) await user.type(s.getByLabelText(`Books to read in ${thisYear} for Pat`), text);
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      expect((await s.findByRole('alert')).textContent).toBe('The goal must be a whole number from 1 to 1000');
      expect(goalCalls(api).map((c) => c.name)).toEqual(['SettingsGoals']);
    });

    it('accepts the largest goal the API allows', async () => {
      const api = renderSettings({
        SettingsGoals: [goals(null), goals(goal(thisYear, 1000))],
        SetGoal: { data: { setGoal: goal(thisYear, 1000) } },
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      await user.type(s.getByLabelText(`Books to read in ${thisYear} for Pat`), '1000');
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      await s.findByText(row(/Pat: 0 of 1000 books read/));
      expect(goalCalls(api)[1]!.variables).toMatchObject({ target: 1000 });
    });

    it('shows the API’s reason and keeps what was typed', async () => {
      renderSettings({ SettingsGoals: goals(null), SetGoal: failure('Profile not found') });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      await user.type(s.getByLabelText(`Books to read in ${thisYear} for Pat`), '12');
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      expect((await s.findByRole('alert')).textContent).toBe('Profile not found');
      expect((s.getByLabelText(`Books to read in ${thisYear} for Pat`) as HTMLInputElement).value).toBe('12');
    });

    it('clears a "whole number" message once a goal is accepted', async () => {
      renderSettings({
        SettingsGoals: [goals(null), goals(goal(thisYear, 12))],
        SetGoal: { data: { setGoal: goal(thisYear, 12) } },
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: no goal/));
      const box = s.getByLabelText(`Books to read in ${thisYear} for Pat`);
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      await s.findByRole('alert');
      await user.type(box, '12');
      await user.click(s.getByRole('button', { name: 'Set goal for Pat' }));
      await waitFor(() => expect(s.queryByRole('alert')).toBeNull());
    });
  });

  describe('how much “Set goal” stands out', () => {
    const label = `Books to read in ${thisYear} for Pat`;
    const emphasis = (button: HTMLElement) =>
      ['solid', 'soft'].filter((variant) => button.classList.contains(`rt-variant-${variant}`));
    const open = async (saved: unknown, handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderSettings({ SettingsGoals: goals(saved), ...handlers });
      const user = userEvent.setup();
      const s = await section();
      const box = (await s.findByLabelText(label)) as HTMLInputElement;
      const button = s.getByRole('button', { name: 'Set goal for Pat' });
      const type = async (text: string) => {
        await user.clear(box);
        if (text) await user.type(box, text);
      };
      return { api, user, s, box, button, type };
    };

    it.each([
      { saved: goal(thisYear, 12), text: '12', variant: 'soft' },
      { saved: goal(thisYear, 12), text: ' 12 ', variant: 'soft' },
      { saved: goal(thisYear, 12), text: '012', variant: 'soft' },
      { saved: goal(thisYear, 12), text: '13', variant: 'solid' },
      { saved: goal(thisYear, 12), text: '12a', variant: 'solid' },
      { saved: goal(thisYear, 12), text: '', variant: 'solid' },
      { saved: null, text: '', variant: 'soft' },
      { saved: null, text: '  ', variant: 'soft' },
      { saved: null, text: '5', variant: 'solid' },
      { saved: null, text: '0', variant: 'solid' },
    ])('is $variant for "$text" with the goal $saved.target', async ({ saved, text, variant }) => {
      const { button, type } = await open(saved);
      await type(text);
      expect(emphasis(button)).toEqual([variant]);
    });

    it('can be pressed while soft, and an empty box gets the message', async () => {
      const { user, s, button } = await open(null);
      expect(button.getAttribute('aria-disabled')).toBe('false');
      await user.click(button);
      expect((await s.findByRole('alert')).textContent).toBe('The goal must be a whole number from 1 to 1000');
    });

    it('goes back to soft once the goal is saved, as the same button with the focus', async () => {
      const { user, button, type } = await open(null, {
        SettingsGoals: [goals(null), goals(goal(thisYear, 5))],
        SetGoal: { data: { setGoal: goal(thisYear, 5) } },
      });
      await type('5');
      await user.click(button);
      await waitFor(() => expect(emphasis(button)).toEqual(['soft']));
      expect(document.activeElement).toBe(button);
    });

    it('stays solid, with what was typed, after a refusal, and goes soft on a retry that works', async () => {
      const { user, s, box, button, type } = await open(goal(thisYear, 12), {
        SettingsGoals: [goals(goal(thisYear, 12)), goals(goal(thisYear, 20))],
        SetGoal: [failure('Profile not found'), { data: { setGoal: goal(thisYear, 20) } }],
      });
      await type('20');
      await user.click(button);
      await s.findByRole('alert');
      expect([box.value, ...emphasis(button)]).toEqual(['20', 'solid']);
      await user.click(button);
      await waitFor(() => expect(emphasis(button)).toEqual(['soft']));
    });
  });

  it('shows the words alone on the label and buttons', async () => {
    renderSettings({ SettingsGoals: goals(goal(thisYear, 12)) });
    const s = await section();
    const button = await s.findByRole('button', { name: 'Remove goal for Pat' });
    const shown = (element: Element) => {
      const copy = element.cloneNode(true) as Element;
      copy.querySelectorAll('span[style*="position: absolute"]').forEach((hidden) => hidden.remove());
      return copy.textContent.trim();
    };
    expect(shown(s.getByLabelText(`Books to read in ${thisYear} for Pat`).closest('label')!)).toBe(
      `Books to read in ${thisYear}`,
    );
    expect(shown(s.getByRole('button', { name: 'Set goal for Pat' }))).toBe('Set goal');
    expect(shown(button)).toBe('Remove goal');
  });

  describe('removing a goal', () => {
    it('is offered only to a reader who has one', async () => {
      renderSettings({ SettingsGoals: goals(goal(thisYear, 12)) });
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12/));
      expect(s.getByRole('button', { name: 'Remove goal for Pat' })).toBeTruthy();
      expect(s.queryByRole('button', { name: 'Remove goal for Sam' })).toBeNull();
    });

    it('removes the goal for that reader and year, shows "no goal" and empties the box', async () => {
      const api = renderSettings({
        SettingsGoals: [goals(goal(thisYear, 12)), goals(null)],
        RemoveGoal: { data: { removeGoal: true } },
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12/));
      await user.click(s.getByRole('button', { name: 'Remove goal for Pat' }));
      await user.click(s.getByRole('button', { name: 'Yes, remove Pat’s goal' }));
      expect(await s.findByText(row(/Pat: no goal/))).toBeTruthy();
      expect(goalCalls(api)[1]).toEqual({ name: 'RemoveGoal', variables: { profileId: 'p-1', year: thisYear } });
      expect((s.getByLabelText(`Books to read in ${thisYear} for Pat`) as HTMLInputElement).value).toBe('');
      expect(s.queryByRole('button', { name: 'Remove goal for Pat' })).toBeNull();
    });

    it('shows the API’s reason when the goal cannot be removed, and keeps the goal', async () => {
      renderSettings({ SettingsGoals: goals(goal(thisYear, 12)), RemoveGoal: failure('Goal not found') });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12/));
      await user.click(s.getByRole('button', { name: 'Remove goal for Pat' }));
      await user.click(s.getByRole('button', { name: 'Yes, remove Pat’s goal' }));
      expect((await s.findByRole('alert')).textContent).toContain('Goal not found');
      expect(s.getByText(row(/Pat: 0 of 12/))).toBeTruthy();
    });
  });

  describe('the question before a goal is removed', () => {
    const PAT_QUESTION = `Remove Pat’s goal of 12 books for ${thisYear}?`;
    const both = () => goals(goal(thisYear, 12), goal(thisYear, 1));
    const never = () => new Promise<never>(() => {});

    const open = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderSettings({ SettingsGoals: both(), ...handlers });
      const user = userEvent.setup();
      const s = await section();
      await user.click(await s.findByRole('button', { name: 'Remove goal for Pat' }));
      const press = (name: string) => user.click(s.getByRole('button', { name }));
      const reload = () => act(() => api.client.refetchQueries({ include: ['SettingsGoals'] }));
      const removals = () => goalCalls(api).filter((c) => c.name === 'RemoveGoal');
      return { api, user, s, press, reload, removals };
    };
    const line = (s: Awaited<ReturnType<typeof section>>, name: string) =>
      within(s.getByText(row(new RegExp(`^${name}:`)))).getByText(name).parentElement;
    const question = (s: Awaited<ReturnType<typeof section>>) => s.queryByRole('group');

    it('names the reader, the year and the goal, and takes the focus without removing anything', async () => {
      const { s, removals } = await open();
      expect(s.getByRole('group', { name: PAT_QUESTION })).toBe(document.activeElement);
      expect(s.getByRole('button', { name: 'Remove goal for Pat' }).getAttribute('aria-expanded')).toBe('true');
      expect(removals()).toEqual([]);
    });

    it('closes on a second press of the button that opened it, and keeps the focus there', async () => {
      const { s, press, removals } = await open();
      await press('Remove goal for Pat');
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(s.getByRole('button', { name: 'Remove goal for Pat' }));
      expect(removals()).toEqual([]);
    });

    it('sends nothing on a double press, with another number in the box', async () => {
      const api = renderSettings({ SettingsGoals: both() });
      const user = userEvent.setup();
      const s = await section();
      const button = await s.findByRole('button', { name: 'Remove goal for Pat' });
      const box = s.getByLabelText(`Books to read in ${thisYear} for Pat`);
      await user.clear(box);
      await user.type(box, '99');
      await user.dblClick(button);
      expect(s.getByRole('button', { name: 'Remove goal for Pat' })).toBe(button);
      expect(goalCalls(api).map((c) => c.name)).toEqual(['SettingsGoals']);
    });

    it('says "book" for a goal of one', async () => {
      const { s, press } = await open();
      await press('Remove goal for Sam');
      expect(s.getByRole('group', { name: `Remove Sam’s goal of 1 book for ${thisYear}?` })).toBeTruthy();
    });

    it('closes on "no" and returns the focus to the button that was pressed', async () => {
      const { s, press, removals } = await open();
      await press('Keep Pat’s goal');
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(s.getByRole('button', { name: 'Remove goal for Pat' }));
      expect(removals()).toEqual([]);
    });

    it('moves the focus to the reader’s line after "yes", without waiting for the reload', async () => {
      const api = renderSettings({
        SettingsGoals: [both(), never] as never,
        RemoveGoal: { data: { removeGoal: true } },
      });
      const user = userEvent.setup();
      const s = await section();
      await user.click(await s.findByRole('button', { name: 'Remove goal for Pat' }));
      await user.click(s.getByRole('button', { name: 'Yes, remove Pat’s goal' }));
      await s.findByText(row(/Pat: no goal/));
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(line(s, 'Pat'));
      expect(api.calls.filter((c) => c.operationName === 'RemoveGoal')).toHaveLength(1);
    });

    it('sends one request when "yes" is pressed twice', async () => {
      const { user, s, removals } = await open({ RemoveGoal: never });
      await user.dblClick(s.getByRole('button', { name: 'Yes, remove Pat’s goal' }));
      expect(removals()).toHaveLength(1);
    });

    it('stays open while the removal is on its way, even if "no" is pressed', async () => {
      const { s, press } = await open({ RemoveGoal: never });
      await press('Yes, remove Pat’s goal');
      await press('Keep Pat’s goal');
      expect(question(s)).toBeTruthy();
    });

    it('stays open when its button is pressed while the removal is on its way', async () => {
      const { s, press } = await open({ RemoveGoal: never });
      await press('Yes, remove Pat’s goal');
      await press('Remove goal for Pat');
      expect(question(s)).toBeTruthy();
      const button = s.getByRole('button', { name: 'Remove goal for Pat' });
      expect([button.getAttribute('aria-disabled'), button.hasAttribute('disabled')]).toEqual(['true', false]);
    });

    it('shows a failure that arrives after the year was changed, on coming back', async () => {
      let refuse!: () => void;
      const refused = new Promise((resolve) => (refuse = () => resolve(failure('Goal not found', 'NOT_FOUND'))));
      const { s, press } = await open({
        SettingsGoals: [both(), goals(goal(thisYear + 1, 5)), both()],
        RemoveGoal: () => refused as never,
      });
      await press('Yes, remove Pat’s goal');
      await press('Later year');
      await s.findByText(row(/Pat: 0 of 5 /));
      await act(async () => refuse());
      await waitFor(() =>
        expect(s.getByRole('button', { name: 'Remove goal for Pat' }).getAttribute('aria-disabled')).toBe('false'),
      );
      expect(s.queryByRole('alert')).toBeNull();
      await press('Earlier year');
      expect((await s.findByRole('alert')).textContent).toBe('Goal not found');
    });

    it('shows a failure in that reader’s row, and leaves the focus on "yes"', async () => {
      const { s, press } = await open({ RemoveGoal: failure('Goal not found', 'NOT_FOUND') });
      await press('Yes, remove Pat’s goal');
      const alert = await s.findByRole('alert');
      expect(alert.textContent).toBe('Goal not found');
      expect(alert.closest('li')).toBe(line(s, 'Pat')!.closest('li'));
      expect(document.activeElement).toBe(s.getByRole('button', { name: 'Yes, remove Pat’s goal' }));
    });

    it('takes the failure away on "no"', async () => {
      const { s, press } = await open({ RemoveGoal: failure('Goal not found', 'NOT_FOUND') });
      await press('Yes, remove Pat’s goal');
      await s.findByRole('alert');
      await press('Keep Pat’s goal');
      expect(s.queryByRole('alert')).toBeNull();
    });

    it('takes the failure away when a goal is then set', async () => {
      const { s, press } = await open({
        RemoveGoal: failure('Goal not found', 'NOT_FOUND'),
        SetGoal: { data: { setGoal: goal(thisYear, 12) } },
      });
      await press('Yes, remove Pat’s goal');
      await s.findByRole('alert');
      await press('Set goal for Pat');
      expect(s.queryByRole('alert')).toBeNull();
    });

    it('keeps a conflict’s message by the row when the reload it causes closes the question', async () => {
      const { s, press } = await open({
        SettingsGoals: [both(), goals(goal(thisYear, 30), goal(thisYear, 1))],
        RemoveGoal: failure('Someone else changed this', 'CONFLICT'),
      });
      await press('Yes, remove Pat’s goal');
      expect((await s.findByRole('alert')).textContent).toBe('Someone else changed this');
      expect(question(s)).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(line(s, 'Pat')));
    });

    it('keeps the first question open when another is opened, and focuses the new one', async () => {
      const { s, press } = await open();
      await press('Remove goal for Sam');
      expect(s.getAllByRole('group')).toHaveLength(2);
      expect(document.activeElement!.textContent).toContain('Sam’s goal');
    });

    it('leaves the other question open when one is answered', async () => {
      const { s, press, removals } = await open();
      await press('Remove goal for Sam');
      await press('Keep Sam’s goal');
      expect(s.getByRole('group', { name: PAT_QUESTION })).toBeTruthy();
      expect(document.activeElement).toBe(s.getByRole('button', { name: 'Remove goal for Sam' }));
      expect(removals()).toEqual([]);
    });

    it('closes when the year changes, and stays closed on coming back', async () => {
      const { s, press } = await open({ SettingsGoals: [both(), goals(goal(thisYear + 1, 12)), both()] });
      await press('Later year');
      await s.findByLabelText(`Books to read in ${thisYear + 1} for Pat`);
      expect(question(s)).toBeNull();
      await press('Earlier year');
      await s.findByRole('button', { name: 'Remove goal for Sam' });
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(s.getByRole('button', { name: 'Earlier year' }));
    });

    it.each([
      { change: 'is changed', next: goal(thisYear, 30), text: /Pat: 0 of 30/ },
      { change: 'is removed', next: null, text: /Pat: no goal/ },
    ])('closes when the goal $change elsewhere, and focuses the reader’s line', async ({ next, text }) => {
      const { s, reload } = await open({ SettingsGoals: [both(), goals(next, goal(thisYear, 1))] });
      await reload();
      await s.findByText(row(text));
      expect(question(s)).toBeNull();
      expect(document.activeElement).toBe(line(s, 'Pat'));
    });

    it('stays closed when the goal changes back', async () => {
      const { s, reload } = await open({ SettingsGoals: [both(), goals(goal(thisYear, 30)), both()] });
      await reload();
      await s.findByText(row(/Pat: 0 of 30/));
      await reload();
      await s.findByText(row(/Pat: 0 of 12/));
      expect(question(s)).toBeNull();
    });

    it('stays open, with its focus, when only the books read change', async () => {
      const { s, reload } = await open({ SettingsGoals: [both(), goals(goal(thisYear, 12, 4), goal(thisYear, 1))] });
      await reload();
      await s.findByText(row(/Pat: 4 of 12/));
      expect(s.getByRole('group', { name: PAT_QUESTION })).toBe(document.activeElement);
    });

    it('leaves the focus of someone who has moved on', async () => {
      const { user, s, reload } = await open({ SettingsGoals: [both(), goals(goal(thisYear, 30), goal(thisYear, 1))] });
      const box = s.getByLabelText(`Books to read in ${thisYear} for Sam`);
      await user.click(box);
      await reload();
      await s.findByText(row(/Pat: 0 of 30/));
      expect(document.activeElement!.tagName).toBe('INPUT');
    });

    it('focuses the section’s heading when the reader goes away', async () => {
      const without = both();
      without.data.family.profiles.shift();
      const { s, reload } = await open({ SettingsGoals: [both(), without] });
      await reload();
      await waitFor(() => expect(s.queryByText(row(/Pat:/))).toBeNull());
      expect(document.activeElement).toBe(s.getByRole('heading', { name: 'Reading goals' }));
    });
  });

  describe('after the time zone is saved', () => {
    const zone = (timezone: string) => ({ data: { family: { __typename: 'Family', id: 'f-1', timezone } } });
    // A function, because fakeApi uses up the list it is given.
    const newZone = () => ({
      SettingsTimezone: [zone('America/Chicago'), zone('Europe/Paris')],
      SetTimezone: { data: { setTimezone: { __typename: 'Family', id: 'f-1', timezone: 'Europe/Paris' } } },
    });

    const saveNewZone = async (user: ReturnType<typeof userEvent.setup>) => {
      const s = within(screen.getByRole('region', { name: 'Time zone' }));
      await user.type(await s.findByRole('searchbox'), 'paris');
      await user.click(s.getByRole('button', { name: 'Paris Europe' }));
      await user.click(s.getByRole('button', { name: 'Save time zone: Paris' }));
      await user.click(s.getByRole('button', { name: 'Change it' }));
    };

    it.each([
      { direction: 'forward', before: `${thisYear}-12-31`, after: `${thisYear + 1}-01-01`, year: thisYear + 1 },
      { direction: 'back', before: `${thisYear}-01-01`, after: `${thisYear - 1}-12-31`, year: thisYear - 1 },
    ])('follows the family’s year $direction, with that year’s goals', async ({ before, after, year }) => {
      renderSettings({
        ...newZone(),
        SettingsGoals: [goals(goal(thisYear, 12, 11), null, before), goals(goal(year, 30, 4), null, after)],
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 11 of 12 books read/));
      await saveNewZone(user);
      expect(await s.findByText(row(/Pat: 4 of 30 books read/))).toBeTruthy();
      expect(s.getByText(String(year), { selector: 'strong' })).toBeTruthy();
      expect((s.getByLabelText(`Books to read in ${year} for Pat`) as HTMLInputElement).value).toBe('30');
    });

    it('stays on a year picked with the arrows, even the one it started on', async () => {
      const newYear = `${thisYear + 1}-01-01`;
      const api = renderSettings({
        ...newZone(),
        SettingsGoals: [
          goals(goal(thisYear, 12), null, `${thisYear}-12-31`),
          goals(goal(thisYear - 1, 20), null, `${thisYear}-12-31`),
          goals(goal(thisYear, 12), null, `${thisYear}-12-31`),
          goals(goal(thisYear, 12, 9), null, newYear),
        ],
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12 books read/));
      await user.click(s.getByRole('button', { name: 'Earlier year' }));
      await s.findByText(row(/Pat: 0 of 20 books read/));
      await user.click(s.getByRole('button', { name: 'Later year' }));
      await s.findByText(row(/Pat: 0 of 12 books read/));
      await saveNewZone(user);
      expect(await s.findByText(row(/Pat: 9 of 12 books read/))).toBeTruthy();
      expect(s.getByText(String(thisYear), { selector: 'strong' })).toBeTruthy();
      expect(goalCalls(api).at(-1)!.variables).toEqual({ year: thisYear });
    });

    it('keeps what was typed when the year is the same', async () => {
      const api = renderSettings({
        ...newZone(),
        SettingsGoals: [goals(goal(thisYear, 12)), goals(goal(thisYear, 12, 1))],
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12 books read/));
      await user.type(s.getByLabelText(`Books to read in ${thisYear} for Sam`), '7');
      await saveNewZone(user);
      await s.findByText(row(/Pat: 1 of 12 books read/));
      expect((s.getByLabelText(`Books to read in ${thisYear} for Sam`) as HTMLInputElement).value).toBe('7');
      expect(goalCalls(api)).toHaveLength(2);
    });

    it('blames only the goals when they cannot be refreshed', async () => {
      renderSettings({
        ...newZone(),
        SettingsGoals: [goals(goal(thisYear, 12)), failure('Not authorized', 'FORBIDDEN')],
      });
      const user = userEvent.setup();
      const s = await section();
      await s.findByText(row(/Pat: 0 of 12 books read/));
      await saveNewZone(user);
      expect((await s.findByRole('alert')).textContent).toContain('Not authorized');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByText(/^Set to /).textContent).toContain('Paris');
    });
  });

  it('shows the API’s message when the goals cannot be loaded', async () => {
    renderSettings({ SettingsGoals: failure('Not authorized') });
    expect((await (await section()).findByRole('alert')).textContent).toContain('Not authorized');
  });
});
