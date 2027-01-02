import { ApolloProvider } from '@apollo/client/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import FinishQuestion from '../src/FinishQuestion.tsx';
import Home from '../src/Home.tsx';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));
vi.mock('../src/FamilyReading.tsx', () => ({ default: () => null }));

type Handlers = Parameters<typeof fakeApi>[0];

const family = (fields: Record<string, unknown>) => ({
  data: { family: { __typename: 'Family', id: 'f-1', ...fields } },
});
const refusal = { errors: [{ message: 'Not like that', extensions: { code: 'BAD_USER_INPUT' } }] };
const goal = (target: number) => ({ __typename: 'ReadingGoal', year: 2027, target, booksRead: 0 });
const goals = (patGoal: unknown) =>
  family({ today: '2027-01-15', profiles: [{ __typename: 'Profile', id: 'p-1', name: 'Pat', goal: patGoal }] });

const pat = { __typename: 'Profile', id: 'p-1', name: 'Pat', emoji: null, color: null, isParent: false };
const settings: Handlers = {
  SettingsProfiles: family({ name: 'The Gnls', profiles: [pat, { ...pat, id: 'p-2', name: 'Sam' }] }),
  SettingsGoals: goals(null),
  SettingsTimezone: family({ timezone: 'America/Chicago' }),
  SettingsJoinRequests: family({ joinRequests: [] }),
  SettingsAdults: family({ adults: [] }),
  RenewParentUnlock: {
    data: {
      renewParentUnlock: {
        __typename: 'ParentUnlock',
        token: 'parent',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      },
    },
  },
};

const readerPage: Handlers = {
  ProfilePage: {
    data: {
      family: { __typename: 'Family', id: 'f-1', today: '2027-01-15' },
      profile: { __typename: 'Profile', id: 'p-1', name: 'Pat', emoji: null, color: null, goal: null, shelf: [] },
    },
  },
  LastYearGoal: { data: { profile: { __typename: 'Profile', id: 'p-1', goal: null } } },
};

function renderAt(path: string, handlers: Handlers) {
  const api = fakeApi(handlers);
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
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
  return api;
}

function heldReply() {
  let release!: (reply: unknown) => void;
  const reply = new Promise((resolve) => (release = resolve));
  return { handler: () => reply, release };
}

const sent = (api: ReturnType<typeof fakeApi>, operation: string) =>
  api.calls.filter((call) => call.operationName === operation).length;

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const box = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;

const waitUntilUnavailable = (name: string | RegExp) =>
  waitFor(() => expect(button(name).getAttribute('aria-disabled')).toBe('true'));

interface SavingForm {
  form: string;
  operation: string;
  pressed: string;
  field?: string;
  open: (operationReply: () => Promise<unknown>) => Promise<ReturnType<typeof fakeApi>>;
}

const FORMS: SavingForm[] = [
  {
    form: 'the goal form on the reader’s page',
    operation: 'SetGoal',
    pressed: 'Save goal',
    field: 'Books to read in 2027',
    async open(reply) {
      const api = renderAt('/p/p-1', { ...readerPage, SetGoal: reply });
      await userEvent.click(await screen.findByRole('button', { name: 'Set a goal' }));
      await userEvent.type(box('Books to read in 2027'), '5');
      return api;
    },
  },
  {
    form: 'a goal in Settings',
    operation: 'SetGoal',
    pressed: 'Set goal for Pat',
    field: 'Books to read in 2027 for Pat',
    async open(reply) {
      const api = renderAt('/settings', { ...settings, SetGoal: reply });
      await userEvent.type(await screen.findByLabelText('Books to read in 2027 for Pat'), '5');
      return api;
    },
  },
  {
    form: 'adding a reader',
    operation: 'CreateProfile',
    pressed: 'Add reader',
    field: 'Name',
    async open(reply) {
      const api = renderAt('/settings', { ...settings, CreateProfile: reply });
      await userEvent.click(await screen.findByRole('button', { name: 'Add a reader' }));
      await userEvent.type(box('Name'), 'Alex');
      return api;
    },
  },
  {
    form: 'an export',
    operation: 'ExportGoodreadsCsv',
    pressed: 'Download books for Pat',
    async open(reply) {
      const api = renderAt('/settings', { ...settings, ExportGoodreadsCsv: reply });
      await screen.findByRole('button', { name: 'Download books for Pat' });
      return api;
    },
  },
  {
    form: 'adding a book by hand',
    operation: 'AddManualBook',
    pressed: 'Add book',
    field: 'Title',
    async open(reply) {
      const api = renderAt('/p/p-1/add', { ...finishReads, AddManualBook: reply });
      await userEvent.type(box(/^title/i), 'Our Zine');
      await userEvent.type(box(/^authors/i), 'Sam');
      return api;
    },
  },
  {
    form: 'creating a family',
    operation: 'CreateFamily',
    pressed: 'Create family',
    field: 'Family name',
    async open(reply) {
      const api = fakeApi({ Me: { data: { me: { __typename: 'Account', familyId: null } } }, CreateFamily: reply });
      render(
        <MemoryRouter>
          <ApolloProvider client={createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch })}>
            <Home />
          </ApolloProvider>
        </MemoryRouter>,
      );
      await userEvent.type(await screen.findByLabelText('Family name'), 'The Gnls');
      await userEvent.type(box('Your name'), 'Pat');
      await userEvent.type(box('Parent PIN'), '4821');
      await userEvent.type(box('Parent PIN again'), '4821');
      return api;
    },
  },
];

// The label changes while it saves.
const whileSaving = (pressed: string) => (pressed === 'Create family' ? 'Creating…' : pressed);

describe.each(FORMS)('$form', ({ operation, pressed, open }) => {
  it('keeps the focus on the pressed button when the save is refused', async () => {
    const held = heldReply();
    await open(held.handler);
    const press = button(pressed);
    await userEvent.click(press);
    await waitUntilUnavailable(whileSaving(pressed));
    expect(press.disabled).toBe(false);

    held.release(refusal);

    expect((await screen.findByRole('alert')).textContent).toBe('Not like that');
    expect(document.activeElement).toBe(press);
    expect(press.getAttribute('aria-disabled')).toBe('false');
  });

  it('sends one request for a second press while saving', async () => {
    const api = await open(heldReply().handler);
    await userEvent.click(button(pressed));
    await waitUntilUnavailable(whileSaving(pressed));

    await userEvent.click(button(whileSaving(pressed)));

    expect(sent(api, operation)).toBe(1);
  });

  it('sends one request for two presses in the same tick', async () => {
    const api = await open(heldReply().handler);
    const press = button(pressed);

    act(() => {
      press.click();
      press.click();
    });

    await waitUntilUnavailable(whileSaving(pressed));
    expect(sent(api, operation)).toBe(1);
  });
});

describe.each(FORMS.filter(({ field }) => field))('$form, by Enter', ({ operation, pressed, field, open }) => {
  it('sends one request for Enter in a field while saving', async () => {
    const api = await open(heldReply().handler);
    const input = box(field === 'Title' ? /^title/i : field!);
    await userEvent.type(input, '{Enter}');
    await waitUntilUnavailable(whileSaving(pressed));

    await userEvent.type(input, '{Enter}');

    expect(sent(api, operation)).toBe(1);
  });
});

describe('a form submitted without its button while saving', () => {
  it.each(FORMS.filter(({ field }) => field))('does nothing in $form', async ({ operation, pressed, field, open }) => {
    const api = await open(heldReply().handler);
    await userEvent.click(button(pressed));
    await waitUntilUnavailable(whileSaving(pressed));
    const input = box(field === 'Title' ? /^title/i : field!);
    // Emptied, so that a handler that goes on would say what is missing.
    fireEvent.change(input, { target: { value: '' } });

    fireEvent.submit(input.closest('form')!);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(sent(api, operation)).toBe(1);
  });
});

describe('Cancel while the save is on its way', () => {
  const CANCELS = [
    {
      form: 'the goal form on the reader’s page',
      save: 'Save goal',
      field: 'Books to read in 2027',
      async open() {
        renderAt('/p/p-1', { ...readerPage, SetGoal: heldReply().handler });
        await userEvent.click(await screen.findByRole('button', { name: 'Set a goal' }));
        await userEvent.type(box('Books to read in 2027'), '5');
      },
    },
    {
      form: 'a reader’s edit form',
      save: 'Save',
      field: 'Name for Pat',
      async open() {
        renderAt('/settings', { ...settings, EditProfile: heldReply().handler });
        await userEvent.click(await screen.findByRole('button', { name: 'Edit Pat' }));
      },
    },
    {
      form: '“Change my look”',
      save: 'Save',
      field: 'Other emoji',
      async open() {
        renderAt('/p/p-1', { ...readerPage, UpdateProfileLook: heldReply().handler });
        await userEvent.click(await screen.findByRole('button', { name: 'Change my look' }));
      },
    },
  ];

  it.each(CANCELS)('leaves $form open and Cancel focusable', async ({ save, field, open }) => {
    await open();
    const form = () => within(box(field).closest('form')!);
    const cancel = form().getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
    await userEvent.click(form().getByRole('button', { name: save }));
    await waitFor(() => expect(cancel.getAttribute('aria-disabled')).toBe('true'));

    await userEvent.click(cancel);

    expect(cancel.disabled).toBe(false);
    expect(box(field)).toBeTruthy();
  });

  it('shows nothing when “Change my look” is submitted again with a bad emoji', async () => {
    renderAt('/p/p-1', { ...readerPage, UpdateProfileLook: heldReply().handler });
    await userEvent.click(await screen.findByRole('button', { name: 'Change my look' }));
    await userEvent.click(button('Save'));
    await waitUntilUnavailable('Save');
    fireEvent.change(box('Other emoji'), { target: { value: '123456789' } });

    fireEvent.submit(screen.getByRole('form', { name: 'Change my look' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a goal saved in Settings', () => {
  it('leaves the focus on “Set goal” in that reader’s row', async () => {
    renderAt('/settings', {
      ...settings,
      SettingsGoals: [goals(null), goals(goal(5))],
      SetGoal: { data: { setGoal: goal(5) } },
    });
    await userEvent.type(await screen.findByLabelText('Books to read in 2027 for Pat'), '5');
    const press = button('Set goal for Pat');

    await userEvent.click(press);

    await screen.findByRole('button', { name: 'Remove goal for Pat' });
    expect(document.activeElement).toBe(press);
  });

  it('shows what the API saved in the box', async () => {
    renderAt('/settings', {
      ...settings,
      SettingsGoals: [goals(null), goals(goal(5))],
      SetGoal: { data: { setGoal: goal(5) } },
    });
    await userEvent.type(await screen.findByLabelText('Books to read in 2027 for Pat'), '005');

    await userEvent.click(button('Set goal for Pat'));

    await waitFor(() => expect(box('Books to read in 2027 for Pat').value).toBe('5'));
  });
});

describe('“Use” this device’s time zone while the zone is being saved', () => {
  it('stays focusable and chooses nothing', async () => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    const device = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    device.mockImplementation(function (this: Intl.DateTimeFormat) {
      return { ...real.call(this), timeZone: 'America/Denver' };
    });
    renderAt('/settings', { ...settings, SetTimezone: heldReply().handler });
    await userEvent.type(await screen.findByRole('searchbox', { name: /Find a time zone/ }), 'tokyo');
    await userEvent.click(button(/^Tokyo/));
    await userEvent.click(button(/^Save time zone/));
    await userEvent.click(button('Change it'));
    await waitUntilUnavailable('Use Denver');

    await userEvent.click(button('Use Denver'));

    expect(button('Use Denver').disabled).toBe(false);
    expect(button(/^Save time zone/).textContent).toBe('Save time zone: Tokyo');
    device.mockRestore();
  });
});

describe('a shelf button in the search results while its book is being added', () => {
  const hit = {
    __typename: 'Book',
    sourceId: 's-1',
    title: 'Dog Man',
    authors: ['Ann Lee'],
    pages: 200,
    releaseYear: 2019,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
  };

  const entry = {
    __typename: 'ShelfEntry',
    id: 'e-1',
    shelf: 'TO_READ',
    rating: null,
    review: null,
    dateStarted: null,
    dateAdded: '2027-01-15',
    dateRead: null,
    readCount: 0,
    reads: [],
    currentPage: null,
    currentPercent: null,
    book: { ...hit, id: 'book-1', subtitle: null, description: null },
  };
  const added = { data: { addToShelf: entry } };

  async function openResults() {
    const held = heldReply();
    const api = renderAt('/p/p-1/search', {
      ...finishReads,
      SearchShelf: { data: { profile: { __typename: 'Profile', id: 'p-1', name: 'Pat', shelf: [] } } },
      SearchBooks: { data: { searchBooks: [hit] } },
      ImportBook: { data: { importBook: { __typename: 'Book', id: 'book-1' } } },
      AddToShelf: held.handler,
    });
    await userEvent.type(box(/title, author or isbn/i), 'dog');
    await userEvent.click(button('Search'));
    const press = await screen.findByRole<HTMLButtonElement>('button', { name: 'Want to read' });
    await waitFor(() => expect(press.disabled).toBe(false));
    const book = press.closest<HTMLElement>('[tabindex="-1"]')!;
    return { api, press, book, release: held.release };
  }

  async function pressWantToRead() {
    const results = await openResults();
    await userEvent.click(results.press);
    await waitUntilUnavailable('Want to read');
    await waitFor(() => expect(sent(results.api, 'AddToShelf')).toBe(1));
    return results;
  }

  it('sends one request for two presses in the same tick', async () => {
    const { api, press } = await openResults();

    act(() => {
      press.click();
      press.click();
    });

    await waitFor(() => expect(sent(api, 'AddToShelf')).toBe(1));
    expect(sent(api, 'ImportBook')).toBe(1);
  });

  it('stays focusable and sends one request', async () => {
    const { api, press } = await pressWantToRead();

    await userEvent.click(press);

    expect(press.disabled).toBe(false);
    expect(document.activeElement).toBe(press);
    expect(sent(api, 'ImportBook')).toBe(1);
  });

  it.each([
    ['added', added, 'Added to Want to read'],
    ['refused', refusal, 'Not like that'],
  ])('moves the focus from it to the book when the book is %s', async (_outcome, reply, message) => {
    const { press, book, release } = await pressWantToRead();
    press.focus();

    release(reply);

    await screen.findByText(message);
    await waitFor(() => expect(document.activeElement).toBe(book));
  });

  it.each([
    ['added', added, 'Added to Want to read'],
    ['refused', refusal, 'Not like that'],
  ])('leaves the focus elsewhere alone when the book is %s', async (_outcome, reply, message) => {
    const { release } = await pressWantToRead();
    box(/title, author or isbn/i).focus();

    release(reply);

    await screen.findByText(message);
    expect(document.activeElement).toBe(box(/title, author or isbn/i));
  });

  it('gives the focus to a refused finish date over a shelf button', async () => {
    const { press, release } = await openResults();
    await userEvent.click(button('Read'));
    await userEvent.click(button('Pick a date'));
    await userEvent.type(box('Year'), '2026');
    await userEvent.click(button('Save'));
    await waitUntilUnavailable('Want to read');
    press.focus();
    const message = 'A book cannot be finished on a day that has not happened yet';

    release({ errors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });

    await screen.findByText(message);
    await waitFor(() => expect(document.activeElement).toBe(box('Year')));
  });
});

describe('the finish question while unavailable', () => {
  const ask = (refusedDate?: string) => {
    const onAnswer = vi.fn();
    render(
      <FinishQuestion
        firstChoice="just-now"
        refused={refusedDate ? { dateRead: refusedDate, message: 'Too late', takeFocus: false } : undefined}
        unavailable
        onAnswer={onAnswer}
        onCancel={() => {}}
      />,
    );
    return onAnswer;
  };

  it.each(['Just now', 'A while ago', 'Pick a date'])('keeps “%s” focusable and takes no answer', async (choice) => {
    const onAnswer = ask();

    await userEvent.click(button(choice));

    expect(button(choice).disabled).toBe(false);
    expect(button(choice).getAttribute('aria-disabled')).toBe('true');
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('keeps “Save” focusable and sends no date', async () => {
    const onAnswer = ask('2026-03');

    await userEvent.click(button('Save'));

    expect(button('Save').disabled).toBe(false);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('sends no date when its form is submitted without the button', () => {
    const onAnswer = ask('2026-03');

    fireEvent.submit(button('Save').closest('form')!);

    expect(onAnswer).not.toHaveBeenCalled();
  });
});
