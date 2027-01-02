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

// The first click after unlocking asks for a fresh token (the lock has its own tests), so the
// fake API answers that, and `names` leaves it out of the calls these tests are about.
const renewed = {
  data: {
    renewParentUnlock: {
      __typename: 'ParentUnlock',
      token: 'parent',
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    },
  },
};

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  // The goals section loads the same readers (both write the cached `family`), and the real API
  // sends the same ones to both, so its stand-in reply repeats the readers last sent to the other.
  let latest: { id: string; name: string }[] = [];
  const queue = [handlers.SettingsProfiles].flat().filter((reply) => reply !== undefined);
  const readersReply = queue.length
    ? {
        SettingsProfiles: () => {
          const reply = (queue.length > 1 ? queue.shift() : queue[0]) as {
            data?: { family?: { profiles?: typeof latest } };
          };
          latest = reply.data?.family?.profiles ?? [];
          return reply;
        },
      }
    : {};
  const api = fakeApi({
    RenewParentUnlock: renewed,
    SettingsGoals: () => goalsFor(latest),
    SettingsTimezone: zoneReply,
    SettingsJoinRequests: noJoinRequests,
    SettingsAdults: noAdults,
    ...handlers,
    ...readersReply,
  });
  const session = createParentSession();
  // Already unlocked: the PIN screen has its own tests.
  session.set({ token: 'parent', expiresAt: Date.now() + 10 * 60_000 });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return Object.assign(api, { client });
};

const reader = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  __typename: 'Profile',
  id,
  name,
  emoji: null,
  color: null,
  isParent: false,
  ...over,
});
const readers = (...profiles: unknown[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles } },
});
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const created = { data: { createProfile: { __typename: 'Profile', id: 'p-9' } } };
const deleted = { data: { deleteProfile: true } };
// The goals section sits on the same page and loads on its own; its tests are in GoalsSection.test.tsx.
const goalsFor = (profiles: { id: string; name: string }[]) => ({
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      today: '2026-06-15',
      profiles: profiles.map((p) => ({ __typename: 'Profile', id: p.id, name: p.name, goal: null })),
    },
  },
});
const zoneReply = { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } };
const noJoinRequests = { data: { family: { __typename: 'Family', id: 'f-1', joinRequests: [] } } };
const noAdults = { data: { family: { __typename: 'Family', id: 'f-1', adults: [] } } };
const elsewhere = new Set([
  'RenewParentUnlock',
  'SettingsGoals',
  'SettingsTimezone',
  'SettingsJoinRequests',
  'SettingsAdults',
]);
const names = (api: ReturnType<typeof fakeApi>) =>
  api.calls.map((c) => c.operationName).filter((name) => !elsewhere.has(name));
// The variables of the request at position `n` in `names(api)`.
const variablesOf = (api: ReturnType<typeof fakeApi>, n: number) => {
  let seen = -1;
  for (let i = 0; i < api.calls.length; i++) {
    if (elsewhere.has(api.calls[i]!.operationName)) continue;
    if (++seen === n) return api.variables[i];
  }
  throw new Error(`no request at position ${n}; saw ${seen + 1}`);
};

const PAT = reader('p-1', 'Pat', { isParent: true });
const SAM = reader('p-2', 'Sam', { emoji: '🦊' });

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const addReader = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Add reader' }));
const openAddForm = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'Add a reader' }));

describe('the readers section of the settings', () => {
  it('lists each reader with their emoji, and marks the parents', async () => {
    const api = renderAt('/settings', { SettingsProfiles: readers(PAT, SAM) });
    const section = await screen.findByRole('region', { name: 'Readers' });
    await within(section).findByRole('button', { name: 'Delete Sam' });
    const items = within(section).getAllByRole('listitem');
    // Each reader: their name, a "Parent" badge only for a parent, and buttons named for them.
    expect(items.map((li) => li.querySelector('strong')?.textContent)).toEqual(['Pat', 'Sam']);
    expect(items.map((li) => within(li).queryByText('Parent') !== null)).toEqual([true, false]);
    // The word alone is shown; the name a screen reader hears says whose.
    const shown = (button: HTMLElement) => {
      const copy = button.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('span[style*="position: absolute"]').forEach((hidden) => hidden.remove());
      return copy.textContent.trim();
    };
    expect(items.map((li) => within(li).getAllByRole('button').map(shown))).toEqual([
      ['Edit', 'Delete'],
      ['Edit', 'Delete'],
    ]);
    expect(within(items[1]!).getByRole('button', { name: 'Edit Sam' })).toBeTruthy();
    expect(within(items[1]!).getByRole('button', { name: 'Delete Sam' })).toBeTruthy();
    // The emoji is a picture beside the name, hidden from screen readers; a reader without one has none.
    expect(items[1]!.querySelector('.reader-avatar')?.textContent).toBe('🦊');
    expect(items[0]!.querySelector('.reader-avatar')?.textContent).toBe('');
    expect(names(api)).toEqual(['SettingsProfiles']);
  });

  describe('the form for a new reader', () => {
    const opener = () => screen.getByRole('button', { name: 'Add a reader' }) as HTMLButtonElement;
    const cancel = () => screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
    const open = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderAt('/settings', { SettingsProfiles: readers(PAT), ...handlers });
      const user = userEvent.setup();
      await openAddForm(user);
      return { api, user };
    };
    const fill = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.type(field(/^name/i), 'Kit');
      await user.type(field(/^emoji/i), '🐱');
      await user.selectOptions(screen.getByLabelText('Color'), 'Blue');
      await user.click(screen.getByLabelText(/this reader is a parent/i));
    };
    const typed = () => [
      field(/^name/i).value,
      field(/^emoji/i).value,
      (screen.getByLabelText('Color') as HTMLSelectElement).value,
      (screen.getByLabelText(/this reader is a parent/i) as HTMLInputElement).checked,
    ];

    it('is closed at first', async () => {
      renderAt('/settings', { SettingsProfiles: readers(PAT) });
      await screen.findByRole('button', { name: 'Add a reader' });
      expect(screen.queryByLabelText(/^name/i)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add reader' })).toBeNull();
      expect(opener().getAttribute('aria-expanded')).toBe('false');
    });

    it('opens from its button, with the focus on Name', async () => {
      await open();
      expect(opener().getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(field(/^name/i));
    });

    it.each([
      ['Cancel', cancel],
      ['a second press of its button', opener],
    ])('is emptied and closed by %s, with the focus on “Add a reader”', async (_, button) => {
      const { api, user } = await open();
      await fill(user);
      await user.click(button());
      expect(screen.queryByLabelText(/^name/i)).toBeNull();
      expect(document.activeElement).toBe(opener());
      expect(opener().getAttribute('aria-expanded')).toBe('false');
      expect(names(api)).toEqual(['SettingsProfiles']);
      await user.click(opener());
      expect(typed()).toEqual(['', '', '', false]);
    });

    it('closes once the reader is added, says so, and focuses “Add a reader”', async () => {
      const { user } = await open({ CreateProfile: created });
      await user.type(field(/^name/i), '  Kit ');
      await addReader(user);
      await waitFor(() => expect(screen.queryByLabelText(/^name/i)).toBeNull());
      expect(document.activeElement).toBe(opener());
      expect(screen.getByText('Added Kit.').getAttribute('aria-live')).toBe('polite');
    });

    it('drops the “Added” words when it is opened again', async () => {
      const { user } = await open({ CreateProfile: created });
      await user.type(field(/^name/i), 'Kit');
      await addReader(user);
      await screen.findByText('Added Kit.');
      await user.click(opener());
      expect(screen.queryByText('Added Kit.')).toBeNull();
    });

    it('stays open with what was typed when the add is refused, saying why inside it', async () => {
      const { user } = await open({ CreateProfile: failure('A family can have at most 20 profiles') });
      await fill(user);
      await addReader(user);
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain('at most 20 profiles');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(field(/^name/i).closest('form')!.contains(alert)).toBe(true);
      expect(typed()).toEqual(['Kit', '🐱', '#3366cc', true]);
      expect(screen.queryByText(/^Added/)).toBeNull();
    });

    it('takes a refusal away with it on Cancel', async () => {
      const { user } = await open({ CreateProfile: failure('nope') });
      await user.type(field(/^name/i), 'Kit');
      await addReader(user);
      await screen.findByRole('alert');
      await user.click(cancel());
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it.each([
      ['Cancel', cancel],
      ['its button', opener],
    ])('is not closed by %s while the add is on its way, so a refusal still shows', async (_, button) => {
      let refuse!: () => void;
      const refused = new Promise((resolve) => (refuse = () => resolve(failure('nope'))));
      const { user } = await open({ CreateProfile: () => refused as never });
      await user.type(field(/^name/i), 'Kit');
      await addReader(user);
      await waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('true'));
      await user.click(button());
      expect(field(/^name/i).value).toBe('Kit');
      expect(button().disabled).toBe(false);
      await act(async () => refuse());
      expect((await screen.findByRole('alert')).textContent).toBe('nope');
    });

    it('adds the reader on a second try after a refusal', async () => {
      const { api, user } = await open({ CreateProfile: [failure('nope'), created] });
      await user.type(field(/^name/i), 'Kit');
      await addReader(user);
      await screen.findByRole('alert');
      await addReader(user);
      expect(await screen.findByText('Added Kit.')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(names(api).filter((name) => name === 'CreateProfile')).toHaveLength(2);
    });
  });

  describe('adding a reader', () => {
    it('sends what was entered, trimmed, and then shows the new list', async () => {
      const api = renderAt('/settings', {
        SettingsProfiles: [readers(PAT), readers(PAT, reader('p-9', 'Kit', { emoji: '🐱' }))],
        CreateProfile: created,
      });
      const user = userEvent.setup();
      await openAddForm(user);
      await user.type(field(/^name/i), '  Kit ');
      await user.type(field(/^emoji/i), ' 🐱 ');
      await user.selectOptions(screen.getByLabelText('Color'), 'Blue');
      await addReader(user);
      expect(await screen.findByRole('button', { name: 'Delete Kit' })).toBeTruthy();
      expect(variablesOf(api, 1)).toEqual({ input: { name: 'Kit', emoji: '🐱', color: '#3366cc', isParent: false } });
    });

    it('sends null for an empty emoji and no colour, and passes on "this reader is a parent"', async () => {
      const api = renderAt('/settings', { SettingsProfiles: [readers(PAT), readers(PAT)], CreateProfile: created });
      const user = userEvent.setup();
      await openAddForm(user);
      await user.type(field(/^name/i), 'Lee');
      await user.click(screen.getByLabelText(/this reader is a parent/i));
      await addReader(user);
      await waitFor(() => expect(names(api)).toContain('CreateProfile'));
      expect(variablesOf(api, 1)).toEqual({ input: { name: 'Lee', emoji: null, color: null, isParent: true } });
    });

    it('says what marking a reader as a parent changes', async () => {
      renderAt('/settings', { SettingsProfiles: readers(PAT) });
      await openAddForm(userEvent.setup());
      const note = screen.getByText('Only adds a Parent label. Anyone with the PIN can change settings.');
      expect(screen.getByLabelText(/this reader is a parent/i).getAttribute('aria-describedby')).toBe(note.id);
    });

    it('wants a name before it sends anything', async () => {
      const api = renderAt('/settings', { SettingsProfiles: readers(PAT) });
      const user = userEvent.setup();
      await openAddForm(user);
      await user.type(field(/^name/i), '   ');
      await addReader(user);
      expect((await screen.findByRole('alert')).textContent).toBe('Give the reader a name');
      expect(names(api)).toEqual(['SettingsProfiles']);
    });

    it('counts an emoji in characters, as the API does', async () => {
      const api = renderAt('/settings', { SettingsProfiles: [readers(PAT), readers(PAT)], CreateProfile: created });
      const user = userEvent.setup();
      await openAddForm(user);
      await user.type(field(/^name/i), 'Kit');
      // Nine emoji are too many, however they are counted.
      await user.type(field(/^emoji/i), '🦊'.repeat(9));
      await addReader(user);
      expect((await screen.findByRole('alert')).textContent).toBe('Emoji must be at most 8 characters');
      expect(names(api)).not.toContain('CreateProfile');
      // A family emoji is seven characters but eleven UTF-16 units: it must be accepted.
      await user.clear(field(/^emoji/i));
      await user.type(field(/^emoji/i), '👨‍👩‍👧‍👦');
      await addReader(user);
      await waitFor(() => expect(names(api)).toContain('CreateProfile'));
      expect((variablesOf(api, names(api).indexOf('CreateProfile')) as { input: { emoji: string } }).input.emoji).toBe(
        '👨‍👩‍👧‍👦',
      );
    });
  });

  describe('editing a reader', () => {
    const edited = (name: string, isParent: boolean) => ({
      data: { editProfile: { __typename: 'Profile', id: 'p-1', name, isParent } },
    });
    const nameBox = () => screen.getByLabelText('Name for Pat') as HTMLInputElement;
    const form = () => within(nameBox().closest('form')!);
    const parentBox = () => form().getByLabelText('This reader is a parent') as HTMLInputElement;
    const save = (user: ReturnType<typeof userEvent.setup>) => user.click(form().getByRole('button', { name: 'Save' }));
    const patsRow = () => within(screen.getByRole('button', { name: /^Edit Pat/ }).closest('li')!);
    const open = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderAt('/settings', { SettingsProfiles: readers(PAT, SAM), ...handlers });
      const user = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Edit Pat' });
      await user.click(button);
      return { api, user, button };
    };

    it('opens with the current name, focused, and the current parent label', async () => {
      const { button } = await open();
      expect(nameBox().value).toBe('Pat');
      expect(document.activeElement).toBe(nameBox());
      expect(parentBox().checked).toBe(true);
      expect(button.getAttribute('aria-expanded')).toBe('true');
    });

    it('keeps the focus on the checkbox when it is toggled from the keyboard', async () => {
      const { user } = await open();
      await user.tab();
      expect(document.activeElement).toBe(parentBox());
      await user.keyboard(' ');
      expect(parentBox().checked).toBe(false);
      expect(document.activeElement).toBe(parentBox());
      await user.tab();
      expect(document.activeElement).toBe(form().getByRole('button', { name: 'Save' }));
    });

    it('says what marking a reader as a parent changes', async () => {
      await open();
      const note = form().getByText('Only adds a Parent label. Anyone with the PIN can change settings.');
      expect(parentBox().getAttribute('aria-describedby')).toBe(note.id);
    });

    it('sends the trimmed name, shows it at once without a refetch, and returns focus to the button', async () => {
      const { api, user, button } = await open({ EditProfile: edited('Patricia', true) });
      await user.clear(nameBox());
      await user.type(nameBox(), '  Patricia {Enter}');
      await user.click(screen.getByRole('button', { name: 'Rename' }));
      expect(await screen.findByRole('button', { name: 'Delete Patricia' })).toBeTruthy();
      expect(variablesOf(api, 1)).toEqual({ profileId: 'p-1', name: 'Patricia', isParent: true });
      expect(names(api)).toEqual(['SettingsProfiles', 'EditProfile']);
      expect(screen.queryByLabelText(/^Name for/)).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(screen.getByText('Saved Patricia.').getAttribute('aria-live')).toBe('polite');
    });

    it('changes only the parent label, which the list follows at once', async () => {
      const { api, user, button } = await open({ EditProfile: edited('Pat', false) });
      await user.click(parentBox());
      await save(user);
      await waitFor(() => expect(patsRow().queryByText('Parent')).toBeNull());
      expect(variablesOf(api, 1)).toEqual({ profileId: 'p-1', name: 'Pat', isParent: false });
      expect(names(api)).toEqual(['SettingsProfiles', 'EditProfile']);
      expect(document.activeElement).toBe(button);
      expect(screen.getByText('Saved Pat.').getAttribute('aria-live')).toBe('polite');
    });

    it('changes the name and the parent label with one press', async () => {
      const { api, user } = await open({ EditProfile: edited('Patricia', false) });
      await user.type(nameBox(), 'ricia');
      await user.click(parentBox());
      await save(user);
      await user.click(form().getByRole('button', { name: 'Rename' }));
      await screen.findByRole('button', { name: 'Delete Patricia' });
      expect(variablesOf(api, 1)).toEqual({ profileId: 'p-1', name: 'Patricia', isParent: false });
      expect(names(api)).toEqual(['SettingsProfiles', 'EditProfile']);
      expect(patsRow().queryByText('Parent')).toBeNull();
    });

    describe('asking before a reader is renamed', () => {
      const question = () => screen.queryByRole('group', { name: /^Rename / });
      const answer = (name: string) => form().getByRole('button', { name });
      const saveButton = () => answer('Save');
      const ask = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
        const page = await open({ EditProfile: edited('Patricia', true), ...handlers });
        await page.user.type(nameBox(), 'ricia');
        await save(page.user);
        return page;
      };

      it('names both and takes focus, sending nothing yet', async () => {
        const { api } = await ask();
        expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Rename Pat to Patricia?' }));
        expect(saveButton().getAttribute('aria-expanded')).toBe('true');
        expect(names(api)).toEqual(['SettingsProfiles']);
      });

      it('returns to the button on “no”, keeping what was typed', async () => {
        const { api, user } = await ask();
        await user.click(answer('Keep the name Pat'));
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(saveButton());
        expect(nameBox().value).toBe('Patricia');
        expect(names(api)).toEqual(['SettingsProfiles']);
      });

      it('renames on “Rename” and returns to the Edit button', async () => {
        const { user, button } = await ask();
        await user.click(answer('Rename'));
        await screen.findByRole('button', { name: 'Delete Patricia' });
        expect(document.activeElement).toBe(button);
      });

      it('sends one request when “Rename” is pressed twice', async () => {
        const { api, user } = await ask({ EditProfile: () => new Promise(() => {}) });
        await user.dblClick(answer('Rename'));
        expect(names(api)).toEqual(['SettingsProfiles', 'EditProfile']);
      });

      it('drops a refusal on “no”', async () => {
        const { user } = await ask({ EditProfile: failure('Not authorized', 'FORBIDDEN') });
        await user.click(answer('Rename'));
        await screen.findByRole('alert');
        await user.click(answer('Keep the name Pat'));
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('closes on a second press of the button, sending nothing', async () => {
        const { api, user } = await ask();
        await save(user);
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(saveButton());
        expect(names(api)).toEqual(['SettingsProfiles']);
      });

      it('sends nothing on a double press', async () => {
        const { api, user } = await open();
        await user.type(nameBox(), 'ricia');
        await user.dblClick(saveButton());
        expect(names(api)).toEqual(['SettingsProfiles']);
      });

      it('is not answered by a second Enter', async () => {
        const { api, user } = await open();
        await user.type(nameBox(), 'ricia{Enter}{Enter}');
        expect(question()).not.toBeNull();
        expect(names(api)).toEqual(['SettingsProfiles']);
      });

      it('closes when the reader goes on typing', async () => {
        const { user } = await ask();
        await user.type(nameBox(), '!');
        expect(question()).toBeNull();
      });

      it('closes when the saved name changes elsewhere', async () => {
        const renamed = reader('p-1', 'Patsy', { isParent: true });
        const api = renderAt('/settings', { SettingsProfiles: [readers(PAT, SAM), readers(renamed, SAM)] });
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Edit Pat' }));
        await user.type(nameBox(), 'ricia{Enter}');
        const box = nameBox();
        await act(() => api.client.refetchQueries({ include: ['SettingsProfiles'] }));
        await waitFor(() => expect(question()).toBeNull());
        expect(document.activeElement).toBe(within(box.closest('form')!).getByRole('button', { name: 'Save' }));
      });

      it('does not ask about spaces at the ends of the name', async () => {
        const { api, user } = await open({ EditProfile: edited('Pat', true) });
        await user.type(nameBox(), '  {Enter}');
        await waitFor(() => expect(names(api)).toEqual(['SettingsProfiles', 'EditProfile']));
        expect(question()).toBeNull();
      });
    });

    it('changes nothing on Cancel, returning focus to the button', async () => {
      const { api, user, button } = await open();
      await user.type(nameBox(), 'ricia');
      await user.click(parentBox());
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByLabelText(/^Name for/)).toBeNull();
      expect(document.activeElement).toBe(button);
      expect(screen.getByRole('button', { name: 'Delete Pat' })).toBeTruthy();
      expect(patsRow().getByText('Parent')).toBeTruthy();
      expect(names(api)).toEqual(['SettingsProfiles']);
      await user.click(button);
      expect([nameBox().value, parentBox().checked]).toEqual(['Pat', true]);
    });

    it('wants a name before it sends anything', async () => {
      const { api, user } = await open();
      await user.clear(nameBox());
      await user.type(nameBox(), '   {Enter}');
      expect(screen.getByRole('alert').textContent).toBe('Give the reader a name');
      expect(names(api)).toEqual(['SettingsProfiles']);
    });

    it('shows a refusal inside the form, keeping what was typed and the focus', async () => {
      const { user } = await open({ EditProfile: failure('Not authorized', 'FORBIDDEN') });
      await user.type(nameBox(), 'ricia{Enter}');
      const yes = screen.getByRole('button', { name: 'Rename' });
      await user.click(yes);
      const alert = await screen.findByRole('alert');
      expect(nameBox().closest('form')!.contains(alert)).toBe(true);
      expect(alert.textContent).toBe('Not authorized');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(nameBox().value).toBe('Patricia');
      expect(document.activeElement).toBe(yes);
    });
  });

  describe('deleting a reader', () => {
    it('asks first, and does nothing if the parent keeps them', async () => {
      const api = renderAt('/settings', { SettingsProfiles: readers(PAT, SAM) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Delete Sam' }));
      expect(screen.getByText('Delete Sam and all their books? This cannot be undone.')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Keep Sam' }));
      expect(screen.queryByText(/cannot be undone/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Delete Sam' })).toBeTruthy();
      expect(names(api)).toEqual(['SettingsProfiles']);
    });

    it('deletes the reader that was confirmed, then shows the new list', async () => {
      const api = renderAt('/settings', {
        SettingsProfiles: [readers(PAT, SAM), readers(PAT)],
        DeleteProfile: deleted,
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Delete Sam' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Sam' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete Sam' })).toBeNull());
      expect(variablesOf(api, 1)).toEqual({ profileId: 'p-2' });
      expect(names(api)).toEqual(['SettingsProfiles', 'DeleteProfile', 'SettingsProfiles']);
      expect(screen.queryByText(/cannot be undone/)).toBeNull();
    });

    const openSettings = async () => {
      const api = renderAt('/settings', { SettingsProfiles: readers(PAT, SAM) });
      const user = userEvent.setup();
      return { api, user, opener: await screen.findByRole('button', { name: 'Delete Sam' }) };
    };

    it('only opens and closes the question on a double click', async () => {
      const { api, user, opener } = await openSettings();
      await user.dblClick(opener);
      expect(screen.queryByText(/cannot be undone/)).toBeNull();
      expect(opener.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByLabelText('Name for Sam')).toBeNull();
      expect(names(api)).toEqual(['SettingsProfiles']);
    });

    it('answers nothing on a second Enter', async () => {
      const { api, user, opener } = await openSettings();
      opener.focus();
      await user.keyboard('{Enter}{Enter}');
      expect(document.activeElement).toBe(screen.getByRole('group', { name: /^Delete Sam and all their books\?/ }));
      expect(names(api)).toEqual(['SettingsProfiles']);
    });

    it('gives the focus back to the button on “Keep”', async () => {
      const { user, opener } = await openSettings();
      await user.click(opener);
      await user.click(screen.getByRole('button', { name: 'Keep Sam' }));
      expect(document.activeElement).toBe(opener);
    });

    it('moves the focus to the “Readers” heading once the reader is gone', async () => {
      renderAt('/settings', { SettingsProfiles: [readers(PAT, SAM), readers(PAT)], DeleteProfile: deleted });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Delete Sam' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Sam' }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Readers' })));
    });

    it('keeps one reader’s question open when another’s is opened', async () => {
      const { user, opener } = await openSettings();
      await user.click(screen.getByRole('button', { name: 'Delete Pat' }));
      await user.click(opener);
      expect(screen.getAllByText(/cannot be undone/)).toHaveLength(2);
    });

    it('leaves the other question open when one is answered', async () => {
      const { user, opener } = await openSettings();
      await user.click(screen.getByRole('button', { name: 'Delete Pat' }));
      await user.click(opener);
      await user.click(screen.getByRole('button', { name: 'Keep Sam' }));
      expect(screen.getByRole('group', { name: /^Delete Pat/ })).toBeTruthy();
      expect(screen.queryByRole('group', { name: /^Delete Sam/ })).toBeNull();
    });

    it('closes the question about a reader who has become the only one', async () => {
      renderAt('/settings', { SettingsProfiles: [readers(PAT, SAM), readers(PAT)], DeleteProfile: deleted });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Delete Pat' }));
      await user.click(screen.getByRole('button', { name: 'Delete Sam' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Sam' }));
      await waitFor(() => expect(screen.queryByText(/cannot be undone/)).toBeNull());
    });

    it('cannot delete the only reader', async () => {
      renderAt('/settings', { SettingsProfiles: readers(PAT) });
      const button = (await screen.findByRole('button', { name: 'Delete Pat' })) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it('shows the API’s reason when the delete is refused, and leaves the question open', async () => {
      renderAt('/settings', {
        SettingsProfiles: readers(PAT, SAM),
        DeleteProfile: failure('A family needs at least one profile'),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Delete Sam' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Sam' }));
      expect((await screen.findByRole('alert')).textContent).toContain('at least one profile');
      expect(screen.getByText(/cannot be undone/)).toBeTruthy();
    });
  });

  it('sends the parent token with the changes', async () => {
    const seen: (string | null)[] = [];
    const api = fakeApi({
      RenewParentUnlock: renewed,
      SettingsGoals: goalsFor([PAT]),
      SettingsTimezone: zoneReply,
      SettingsJoinRequests: noJoinRequests,
      SettingsAdults: noAdults,
      SettingsProfiles: [readers(PAT), readers(PAT)],
      CreateProfile: created,
    });
    const session = createParentSession();
    session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
    const client = createApolloClient({
      getAccessToken: async () => 'tok',
      getParentToken: session.getToken,
      fetch: ((url: unknown, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get('x-parent-token'));
        return api.fetch(url as string, init);
      }) as typeof fetch,
    });
    render(
      <ApolloProvider client={client}>
        <ParentSessionProvider session={session}>
          <RouterProvider router={createMemoryRouter(routes[0]!.children!, { initialEntries: ['/settings'] })} />
        </ParentSessionProvider>
      </ApolloProvider>,
    );
    const user = userEvent.setup();
    await openAddForm(user);
    await user.type(field(/^name/i), 'Kit');
    await addReader(user);
    await waitFor(() => expect(names(api)).toContain('CreateProfile'));
    expect(seen.every((token) => token === 'parent')).toBe(true);
  });

  it('asks for the readers again each time the settings open, so a change made elsewhere shows', async () => {
    const summary = (id: string, name: string) => ({ __typename: 'Profile', id, name, emoji: null, color: null });
    renderAt('/settings', {
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: {
        data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [summary('p-1', 'Pat')] } },
      },
      SettingsProfiles: [readers(PAT), readers(PAT, reader('p-9', 'Kit'))],
    });
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Delete Pat' });
    expect(screen.queryByRole('button', { name: 'Delete Kit' })).toBeNull();
    await user.click(screen.getByRole('link', { name: 'Back to who’s reading' }));
    await user.click(await screen.findByRole('link', { name: 'Parent settings' }));
    expect(await screen.findByRole('button', { name: 'Delete Kit' })).toBeTruthy();
  });

  it('shows the API’s message when the readers cannot be loaded', async () => {
    renderAt('/settings', { SettingsProfiles: failure('Not authorized') });
    // The export section reads the same readers and shows the same error, so there are two.
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.length).toBeGreaterThanOrEqual(1);
    expect(alerts.every((alert) => alert.textContent?.includes('Not authorized'))).toBe(true);
  });

  it('shows a new reader on the “who’s reading” screen when the parent goes back', async () => {
    const profileSummary = (id: string, name: string) => ({
      __typename: 'Profile',
      id,
      name,
      emoji: null,
      color: null,
    });
    renderAt('/', {
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: [
        {
          data: {
            family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [profileSummary('p-1', 'Pat')] },
          },
        },
        {
          data: {
            family: {
              __typename: 'Family',
              id: 'f-1',
              name: 'The Gnls',
              profiles: [profileSummary('p-1', 'Pat'), profileSummary('p-9', 'Kit')],
            },
          },
        },
      ],
      SettingsProfiles: [readers(PAT), readers(PAT, reader('p-9', 'Kit'))],
      CreateProfile: created,
    });
    const user = userEvent.setup();
    await screen.findByRole('link', { name: 'Pat' });
    await user.click(screen.getByRole('link', { name: 'Parent settings' }));
    await openAddForm(user);
    await user.type(field(/^name/i), 'Kit');
    await addReader(user);
    await screen.findByRole('button', { name: 'Delete Kit' });
    await user.click(screen.getByRole('link', { name: 'Back to who’s reading' }));
    expect(await screen.findByRole('link', { name: 'Kit' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pat' })).toBeTruthy();
  });
});
