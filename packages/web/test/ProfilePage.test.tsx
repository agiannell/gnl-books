import { ApolloProvider } from '@apollo/client/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { UNREACHABLE } from '../src/errors.ts';
import ProfilePage from '../src/ProfilePage.tsx';
import { fakeApi } from './fakeApi.ts';

// Its query would only add to the requests counted here.
vi.mock('../src/FamilyReading.tsx', () => ({ default: () => null }));

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi(handlers);
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  render(
    <MemoryRouter initialEntries={[path]}>
      <ApolloProvider client={client}>
        <Routes>
          <Route path="/p/:profileId" element={<ProfilePage />} />
          <Route path="/" element={<p>start</p>} />
        </Routes>
      </ApolloProvider>
    </MemoryRouter>,
  );
  return api;
};

const entry = (id: string, shelf: string, over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id,
  shelf,
  rating: null,
  dateAdded: '2026-01-01',
  dateRead: null,
  currentPage: null,
  book: {
    __typename: 'Book',
    id: `book-${id}`,
    title: `Title ${id}`,
    authors: ['Ann Lee'],
    pages: 200,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
  },
  ...over,
});

const family = (today: string) => ({ __typename: 'Family', id: 'f-1', today });

const profile = (over: Record<string, unknown> = {}, today = '2026-12-15') => ({
  data: {
    family: family(today),
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      emoji: '🦊',
      color: '#3366cc',
      goal: null,
      shelf: [],
      ...over,
    },
  },
});

describe('ProfilePage', () => {
  describe('when the page could not load', () => {
    const offline = () => {
      throw new TypeError('Failed to fetch');
    };

    it('offers to try again, and shows the page once it loads', async () => {
      renderAt('/p/p-2', { ProfilePage: [offline, profile()] });
      expect((await screen.findByRole('alert')).textContent).toContain(UNREACHABLE);
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('heading', { name: /Sam/, level: 1 })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says so again when the retry fails too', async () => {
      let failRetry = () => {};
      const heldRetry = () =>
        new Promise((_, reject) => {
          failRetry = () => reject(new TypeError('Failed to fetch'));
        });
      renderAt('/p/p-2', { ProfilePage: [offline, heldRetry] });
      await screen.findByRole('alert');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      failRetry();
      expect((await screen.findByRole('alert')).textContent).toContain(UNREACHABLE);
    });
  });

  it('names the reader, asking the API for the profile in the address', async () => {
    const api = renderAt('/p/p-2', { ProfilePage: profile() });
    expect(await screen.findByRole('heading', { name: /Sam/, level: 1 })).toBeTruthy();
    expect(api.variables).toEqual([{ id: 'p-2' }]);
    expect(api.calls[0]?.authorization).toBe('Bearer tok');
  });

  it('works without an emoji', async () => {
    renderAt('/p/p-2', { ProfilePage: profile({ emoji: null }) });
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Sam');
  });

  it('shows the reader’s books on their shelves', async () => {
    renderAt('/p/p-2', {
      ProfilePage: profile({
        shelf: [
          entry('e1', 'CURRENTLY_READING', { currentPage: 50 }),
          entry('e2', 'TO_READ'),
          entry('e3', 'READ', { rating: 5, dateRead: '2026-02-14' }),
        ],
      }),
    });
    expect(await screen.findByRole('heading', { name: 'Reading now (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Want to read (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Read (1)' })).toBeTruthy();
    expect(screen.getByText('Page 50 of 200')).toBeTruthy();
    expect(screen.getByRole('img', { name: '5 out of 5 stars' })).toBeTruthy();
    expect(screen.getByText('Finished Feb 14, 2026')).toBeTruthy();
  });

  it('takes the current year from the family’s day, not this computer’s', async () => {
    renderAt('/p/p-2', { ProfilePage: profile({ shelf: [entry('e1', 'READ', { dateRead: '2031-02-14' })] }, '2031-03-01') });
    expect(await screen.findByRole('link', { name: 'Title e1' })).toBeTruthy();
  });

  it('shows this year’s goal when there is one, and nothing about goals when there is not', async () => {
    renderAt('/p/p-2', {
      ProfilePage: [profile({ goal: { __typename: 'ReadingGoal', year: 2026, target: 12, booksRead: 3 } })],
    });
    expect(await screen.findByText('2026 goal: 3 of 12 books')).toBeTruthy();
  });

  it('shows no goal bar without a goal', async () => {
    renderAt('/p/p-2', { ProfilePage: profile({ goal: null }) });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('says the page is not found for a profile the family does not have', async () => {
    renderAt('/p/someone-elses', { ProfilePage: { data: { family: family('2027-01-01'), profile: null } } });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to who’s reading' }).getAttribute('href')).toBe('/');
  });

  it('shows an error when the API refuses', async () => {
    renderAt('/p/p-2', { ProfilePage: { errors: [{ message: 'Not authorized', extensions: { code: 'FORBIDDEN' } }] } });
    expect((await screen.findByRole('alert')).textContent).toContain('Not authorized');
  });
});

const lookSaved = (emoji: string | null, color: string | null) => ({
  data: { updateProfileLook: { __typename: 'Profile', id: 'p-2', emoji, color } },
});

const lookButton = () => screen.getByRole('button', { name: 'Change my look' });
const preview = () => screen.getByRole('img', { name: /^Preview/ });
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');
const otherEmoji = () => screen.getByLabelText('Other emoji') as HTMLInputElement;
const colorChoice = () => screen.getByLabelText('Color') as HTMLSelectElement;
const headerEmoji = () => screen.getByRole('heading', { level: 1 }).closest('.page-title')?.querySelector('.reader-avatar')?.textContent;

describe('changing a reader’s look', () => {
  const openLook = async (over: Record<string, unknown> = {}, handlers: Parameters<typeof fakeApi>[0] = {}) => {
    const api = renderAt('/p/p-2', { ProfilePage: profile(over), ...handlers });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change my look' }));
    return { api, user };
  };

  it('opens with what the reader has chosen, keeping focus on the button', async () => {
    await openLook();
    expect(pressed('Fox')).toBe('true');
    expect(pressed('None')).toBe('false');
    expect(colorChoice().value).toBe('#3366cc');
    expect(otherEmoji().value).toBe('');
    expect(lookButton().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(lookButton());
  });

  it('previews a pick without saving it', async () => {
    const { api, user } = await openLook();
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    expect(preview().textContent).toBe('🐸');
    expect(pressed('Frog')).toBe('true');
    expect(pressed('Fox')).toBe('false');
    expect(headerEmoji()).toBe('🦊');
    expect(api.calls).toHaveLength(1);
  });

  it('says in the preview’s name which emoji is chosen', async () => {
    const { user } = await openLook();
    expect(preview().getAttribute('aria-label')).toBe('Preview: 🦊');
    await user.click(screen.getByRole('button', { name: 'None' }));
    expect(preview().getAttribute('aria-label')).toBe('Preview: none');
  });

  it.each(['Save', 'Cancel'])('brings the reader’s name and face into view on %s', async (action) => {
    const scrolled: [Element, unknown][] = [];
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options) {
      scrolled.push([this, options]);
    });
    const { user } = await openLook({}, { UpdateProfileLook: lookSaved('🦊', '#3366cc') });
    await user.click(screen.getByRole('button', { name: action }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Change my look' })).toBeNull());
    const title = screen.getByRole('heading', { level: 1 }).closest('.page-title');
    expect(scrolled).toEqual([[title, { block: 'nearest' }]]);
    spy.mockRestore();
  });

  it('saves the pick, shows it at once, and returns focus to the button', async () => {
    const { api, user } = await openLook({}, { UpdateProfileLook: lookSaved('🐸', '#3f9d55') });
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    await user.selectOptions(colorChoice(), 'Green');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(headerEmoji()).toBe('🐸'));
    expect(variablesOf(api, 'UpdateProfileLook')).toEqual({ profileId: 'p-2', emoji: '🐸', color: '#3f9d55' });
    expect(screen.queryByRole('form', { name: 'Change my look' })).toBeNull();
    expect(document.activeElement).toBe(lookButton());
    expect(screen.getByText('Your new look is saved.').getAttribute('aria-live')).toBe('polite');
    expect(operations(api)).toEqual(['ProfilePage', 'UpdateProfileLook']);
  });

  it('sets a look for a reader who had none', async () => {
    const { api, user } = await openLook({ emoji: null, color: null }, { UpdateProfileLook: lookSaved('🐱', '#d64545') });
    expect(pressed('None')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Cat' }));
    await user.selectOptions(colorChoice(), 'Red');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(headerEmoji()).toBe('🐱'));
    expect(variablesOf(api, 'UpdateProfileLook')).toEqual({ profileId: 'p-2', emoji: '🐱', color: '#d64545' });
  });

  it('removes the emoji and color', async () => {
    const { api, user } = await openLook({}, { UpdateProfileLook: lookSaved(null, null) });
    await user.click(screen.getByRole('button', { name: 'None' }));
    await user.selectOptions(colorChoice(), 'No color');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(headerEmoji()).toBe(''));
    expect(variablesOf(api, 'UpdateProfileLook')).toEqual({ profileId: 'p-2', emoji: null, color: null });
  });

  it('saves a typed emoji of several code points', async () => {
    const { api, user } = await openLook({}, { UpdateProfileLook: lookSaved('👨‍👩‍👧‍👦', '#3366cc') });
    await user.type(otherEmoji(), '👨‍👩‍👧‍👦');
    expect(preview().textContent).toBe('👨‍👩‍👧‍👦');
    expect(pressed('Fox')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(headerEmoji()).toBe('👨‍👩‍👧‍👦'));
    expect(variablesOf(api, 'UpdateProfileLook')).toMatchObject({ emoji: '👨‍👩‍👧‍👦' });
  });

  it('shows an emoji from outside the grid in the typing box, until one is picked from it', async () => {
    const { user } = await openLook({ emoji: '🏳️‍🌈' });
    expect(otherEmoji().value).toBe('🏳️‍🌈');
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    expect(otherEmoji().value).toBe('');
  });

  it('keeps a color that is not on the list', async () => {
    const { api, user } = await openLook({ color: '#123456' }, { UpdateProfileLook: lookSaved('🐸', '#123456') });
    expect(colorChoice().selectedOptions[0]?.textContent).toBe('Current color');
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(headerEmoji()).toBe('🐸'));
    expect(variablesOf(api, 'UpdateProfileLook')).toMatchObject({ color: '#123456' });
  });

  it('puts everything back on Cancel, returning focus to the button', async () => {
    const { api, user } = await openLook();
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Change my look' })).toBeNull();
    expect(document.activeElement).toBe(lookButton());
    expect(headerEmoji()).toBe('🦊');
    await user.click(lookButton());
    expect(pressed('Fox')).toBe('true');
    expect(api.calls).toHaveLength(1);
  });

  it('refuses a long emoji itself', async () => {
    const { api, user } = await openLook();
    await user.type(otherEmoji(), '🦊'.repeat(9));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('Emoji must be at most 8 characters');
    expect(api.calls).toHaveLength(1);
  });

  it('shows a refused save in the panel, keeping the pick and the focus', async () => {
    const { user } = await openLook({}, { UpdateProfileLook: refusal('Color must look like #3366cc') });
    await user.click(screen.getByRole('button', { name: 'Frog' }));
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.click(save);
    const alert = await screen.findByRole('alert');
    expect(screen.getByRole('form', { name: 'Change my look' }).contains(alert)).toBe(true);
    expect(alert.textContent).toBe('Color must look like #3366cc');
    expect(preview().textContent).toBe('🐸');
    expect(headerEmoji()).toBe('🦊');
    expect(document.activeElement).toBe(save);
  });

  it('keeps Save focusable while saving, and sends only once', async () => {
    const { api, user } = await openLook({}, { UpdateProfileLook: () => new Promise(() => {}) });
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await user.click(save);
    await waitFor(() => expect(save.getAttribute('aria-disabled')).toBe('true'));
    await user.click(save);
    expect(save.disabled).toBe(false);
    expect(operations(api).filter((name) => name === 'UpdateProfileLook')).toHaveLength(1);
  });
});

const goal = (year: number, target: number, booksRead = 0) => ({ __typename: 'ReadingGoal', year, target, booksRead });
const lastYear = (found: ReturnType<typeof goal> | null) => ({
  data: { profile: { __typename: 'Profile', id: 'p-2', goal: found } },
});
const refusal = (message: string) => ({ errors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });
const newYear = (over: Record<string, unknown> = {}) => profile(over, '2027-01-01');
const QUESTION = 'How many books would you like to read in 2027?';

const operations = (api: ReturnType<typeof fakeApi>) => api.calls.map((c) => c.operationName);
const variablesOf = (api: ReturnType<typeof fakeApi>, name: string) => api.variables[operations(api).indexOf(name)];
const box = () => screen.getByLabelText('Books to read in 2027') as HTMLInputElement;

describe('the invitation to set a goal', () => {
  it.each([
    ['reached', goal(2026, 12, 14), 'You read 14 books in 2026 and reached your goal of 12. Well done!'],
    ['exactly reached', goal(2026, 1, 1), 'You read 1 book in 2026 and reached your goal of 1. Well done!'],
    ['partly read', goal(2026, 12, 7), 'You read 7 books toward your goal of 12 in 2026. Every book counts!'],
    ['one read', goal(2026, 12, 1), 'You read 1 book toward your goal of 12 in 2026. Every book counts!'],
    ['none read', goal(2026, 12, 0), 'You set a goal of 12 books in 2026. This year is a fresh start!'],
    ['none read of one', goal(2026, 1, 0), 'You set a goal of 1 book in 2026. This year is a fresh start!'],
  ])('says how last year went when the goal was %s', async (_name, found, words) => {
    const api = renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: lastYear(found) });
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(variablesOf(api, 'LastYearGoal')).toEqual({ id: 'p-2', year: 2026 });
  });

  it('does not mention last year to a reader who had no goal', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: lastYear(null) });
    expect(await screen.findByText(QUESTION)).toBeTruthy();
    expect(screen.queryByText(/2026/)).toBeNull();
  });

  it('still invites, without a word about last year, when last year cannot be loaded', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: refusal('Something broke') });
    expect(await screen.findByRole('button', { name: 'Set a goal' })).toBeTruthy();
    expect(screen.queryByText(/2026/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the shelves while last year is still loading, and no invitation yet', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: () => new Promise(() => {}) });
    expect(await screen.findByText('Want to read (0)')).toBeTruthy();
    expect(screen.queryByText(QUESTION)).toBeNull();
  });

  it('takes no focus when it appears', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: lastYear(null) });
    await screen.findByRole('button', { name: 'Set a goal' });
    expect(document.activeElement).toBe(document.body);
  });

  it('is not shown in December', async () => {
    const api = renderAt('/p/p-2', { ProfilePage: profile({}, '2026-12-31') });
    await screen.findByText('Want to read (0)');
    expect(screen.queryByRole('button', { name: 'Set a goal' })).toBeNull();
    expect(operations(api)).toEqual(['ProfilePage']);
  });

  it('is shown in November', async () => {
    renderAt('/p/p-2', { ProfilePage: profile({}, '2026-11-30'), LastYearGoal: lastYear(null) });
    expect(await screen.findByText('How many books would you like to read in 2026?')).toBeTruthy();
  });

  it('is not shown to a reader who has a goal', async () => {
    const api = renderAt('/p/p-2', { ProfilePage: newYear({ goal: goal(2027, 12) }) });
    await screen.findByText('2027 goal: 0 of 12 books');
    expect(screen.queryByRole('button', { name: 'Set a goal' })).toBeNull();
    expect(operations(api)).toEqual(['ProfilePage']);
  });
});

describe('setting and changing a goal on the reader’s page', () => {
  const openInvitation = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
    const api = renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: lastYear(null), ...handlers });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Set a goal' }));
    return { api, user };
  };

  it('puts the cursor in the box when “Set a goal” is pressed', async () => {
    await openInvitation();
    expect(document.activeElement).toBe(box());
  });

  it('puts the cursor in the box when “Change goal” is pressed', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear({ goal: goal(2027, 12) }) });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Change goal' }));
    expect(document.activeElement).toBe(box());
  });

  it('sets this year’s goal without asking for a PIN, and shows it at once', async () => {
    const { api, user } = await openInvitation({ SetGoal: { data: { setGoal: goal(2027, 24, 2) } } });
    await user.type(box(), ' 24 ');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByText('2027 goal: 2 of 24 books')).toBeTruthy();
    expect(variablesOf(api, 'SetGoal')).toEqual({ profileId: 'p-2', year: 2027, target: 24 });
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.queryByLabelText('Books to read in 2027')).toBeNull();
    expect(operations(api)).toEqual(['ProfilePage', 'LastYearGoal', 'SetGoal']);
  });

  it('keeps the shelves on the page during and after a save', async () => {
    let release: (reply: unknown) => void = () => {};
    const held = new Promise((resolve) => (release = resolve));
    const { user } = await openInvitation({ SetGoal: () => held });
    await user.type(box(), '5');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save goal' }) as HTMLButtonElement).disabled).toBe(true));
    const shelves = screen.getByText('Want to read (0)');
    release({ data: { setGoal: goal(2027, 5) } });
    await screen.findByText('2027 goal: 0 of 5 books');
    expect(screen.getByText('Want to read (0)')).toBe(shelves);
  });

  it.each(['', 'abc', '0', '1001', '1.5'])('does not send %j as a goal', async (text) => {
    const { api, user } = await openInvitation();
    if (text) await user.type(box(), text);
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The goal must be a whole number from 1 to 1000');
    expect(operations(api)).not.toContain('SetGoal');
  });

  it('shows the API’s reason for a refused save and keeps what was typed', async () => {
    const { user } = await openInvitation({ SetGoal: refusal('Profile not found') });
    await user.type(box(), '12');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Profile not found');
    expect(box().value).toBe('12');
  });

  it('backs out of the invitation’s form on Cancel without saving', async () => {
    const { api, user } = await openInvitation();
    await user.type(box(), '12');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Books to read in 2027')).toBeNull();
    expect(screen.getByRole('button', { name: 'Set a goal' })).toBeTruthy();
    expect(operations(api)).not.toContain('SetGoal');
  });

  it('changes a goal from the goal bar, starting from the current target, even in December', async () => {
    const api = renderAt('/p/p-2', {
      ProfilePage: profile({ goal: goal(2026, 12, 3) }),
      SetGoal: { data: { setGoal: goal(2026, 20, 3) } },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change goal' }));
    const input = screen.getByLabelText('Books to read in 2026') as HTMLInputElement;
    expect(input.value).toBe('12');
    await user.clear(input);
    await user.type(input, '20');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByText('2026 goal: 3 of 20 books')).toBeTruthy();
    expect(variablesOf(api, 'SetGoal')).toEqual({ profileId: 'p-2', year: 2026, target: 20 });
    expect(await screen.findByRole('button', { name: 'Change goal' })).toBeTruthy();
    expect(screen.queryByLabelText('Books to read in 2026')).toBeNull();
  });

  it('leaves the goal alone when a change is cancelled', async () => {
    const api = renderAt('/p/p-2', { ProfilePage: newYear({ goal: goal(2027, 12) }) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change goal' }));
    await user.type(box(), '0');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('2027 goal: 0 of 12 books')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change goal' }));
    expect(box().value).toBe('12');
    expect(operations(api)).toEqual(['ProfilePage']);
  });
});

describe('where focus goes when the goal form closes', () => {
  const button = (name: string) => screen.getByRole('button', { name });
  const announced = () => screen.getByRole('status').textContent;

  const open = async (name: string, over: Record<string, unknown> = {}, handlers: Parameters<typeof fakeApi>[0] = {}) => {
    renderAt('/p/p-2', { ProfilePage: newYear(over), LastYearGoal: lastYear(null), ...handlers });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name }));
    return user;
  };

  const save = async (user: ReturnType<typeof userEvent.setup>, target: string) => {
    await user.clear(box());
    await user.type(box(), target);
    await user.click(button('Save goal'));
    await screen.findByRole('button', { name: 'Change goal' });
  };

  it.each([
    ['Set a goal', {}],
    ['Change goal', { goal: goal(2027, 12) }],
  ])('returns to “%s” after Cancel, announcing nothing', async (name, over) => {
    const user = await open(name, over);
    await user.click(button('Cancel'));
    expect(document.activeElement).toBe(button(name));
    expect(announced()).toBe('');
  });

  it.each([
    ['Set a goal', {}],
    ['Change goal', { goal: goal(2027, 12) }],
  ])('moves to “Change goal” and announces the goal after a save from “%s”', async (name, over) => {
    const user = await open(name, over, { SetGoal: { data: { setGoal: goal(2027, 24) } } });
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    await save(user, '24');
    expect(document.activeElement).toBe(button('Change goal'));
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('Goal saved: 24 books in 2027.');
  });

  it('moves focus without scrolling the page', async () => {
    const user = await open('Set a goal');
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await user.click(button('Cancel'));
    expect(focus.mock.contexts.at(-1)).toBe(button('Set a goal'));
    expect(focus.mock.lastCall).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it('empties the announcement when the form is opened again', async () => {
    const user = await open('Change goal', { goal: goal(2027, 12) }, { SetGoal: { data: { setGoal: goal(2027, 12) } } });
    await save(user, '12');
    await user.click(button('Change goal'));
    expect(announced()).toBe('');
    await save(user, '12');
    expect(announced()).toBe('Goal saved: 12 books in 2027.');
  });

  it('takes no focus and announces nothing when the page loads with a goal', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear({ goal: goal(2027, 12) }) });
    await screen.findByRole('button', { name: 'Change goal' });
    expect(document.activeElement).toBe(document.body);
    expect(announced()).toBe('');
  });

  it('takes no focus and announces nothing when the page loads without a goal', async () => {
    renderAt('/p/p-2', { ProfilePage: newYear(), LastYearGoal: lastYear(null) });
    await screen.findByRole('button', { name: 'Set a goal' });
    expect(document.activeElement).toBe(document.body);
    expect(announced()).toBe('');
  });

  it('saves on a second try after a refusal, then moves to “Change goal”', async () => {
    const user = await open('Set a goal', {}, {
      SetGoal: [refusal('Try later'), { data: { setGoal: goal(2027, 12) } }],
    });
    await user.type(box(), '12');
    await user.click(button('Save goal'));
    await screen.findByRole('alert');
    expect(box().value).toBe('12');
    expect(announced()).toBe('');
    await user.click(button('Save goal'));
    await screen.findByRole('button', { name: 'Change goal' });
    expect(document.activeElement).toBe(button('Change goal'));
  });
});
