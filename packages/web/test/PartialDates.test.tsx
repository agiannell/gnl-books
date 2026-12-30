import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { BookPageDocument } from '../src/queries.generated.ts';
import { routes } from '../src/routes.tsx';
import { dayBox, findInPanel, monthList, openDayBox, region, switchButton, yearBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

const read = (id: string, dateRead: string | null = null, dateStarted: string | null = null) => ({
  __typename: 'Read',
  id,
  dateStarted,
  dateRead,
});

const bookPage = (shelf: string, reads: ReturnType<typeof read>[] = [], dateStarted: string | null = null) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: {
        __typename: 'ShelfEntry',
        id: 'e-1',
        shelf,
        rating: null,
        review: null,
        dateStarted: dateStarted ?? reads[0]?.dateStarted ?? null,
        dateRead: reads[0]?.dateRead ?? null,
        readCount: reads.length,
        currentPage: null,
        currentPercent: null,
        reads,
        book: {
          __typename: 'Book',
          id: 'b-1',
          sourceId: 's-1',
          title: 'Dog Man',
          subtitle: null,
          authors: ['Dav Pilkey'],
          pages: 240,
          releaseYear: 2016,
          coverUrl: null,
          seriesName: null,
          seriesPosition: null,
          description: null,
        },
      },
    },
  },
});

const unanswered = () => new Promise(() => {});
const refusal = (message: string) => ({ errors: [{ message, extensions: { code: 'BAD_USER_INPUT' } }] });
const FUTURE_FINISH = 'A book cannot be finished on a day that has not happened yet';
const FUTURE_START = 'A book cannot be started on a day that has not happened yet';

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  const sent = (operation: string) => api.variables.filter((_, index) => api.calls[index]!.operationName === operation);
  return { ...api, client, sent };
};

async function openBook(page: unknown, handlers: Parameters<typeof fakeApi>[0] = {}) {
  const api = renderAt('/p/p-2/book/b-1', { BookPage: page, ...handlers });
  await screen.findByRole('heading', { name: 'Dog Man' });
  return { ...api, user: userEvent.setup() };
}

const pickADate = (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Pick a date' }));

async function fromSearch(save: unknown = unanswered) {
  const hit = {
    __typename: 'Book',
    sourceId: 's-1',
    title: 'Dog Man',
    authors: ['Dav Pilkey'],
    pages: 240,
    releaseYear: 2016,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
  };
  const api = renderAt('/p/p-2/search?q=dog', {
    SearchShelf: { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf: [] } } },
    SearchBooks: { data: { searchBooks: [hit] } },
    ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
    AddToShelf: save,
  });
  const user = userEvent.setup();
  const read = await screen.findByRole('button', { name: 'Read' });
  await waitFor(() => expect((read as HTMLButtonElement).disabled).toBe(false));
  await user.click(read);
  await pickADate(user);
  return { ...api, user };
}

async function fromAddingByHand(save: unknown = unanswered) {
  const api = renderAt('/p/p-2/add', {
    AddManualBook: { data: { addManualBook: { __typename: 'Book', id: 'b-9' } } },
    AddToShelf: save,
  });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/^title/i), 'Zine');
  await user.type(screen.getByLabelText(/^authors/i), 'Cam');
  await user.selectOptions(screen.getByLabelText('Shelf'), 'Read');
  await user.click(screen.getByRole('button', { name: 'Add book' }));
  await pickADate(user);
  return { ...api, user };
}

async function fromMoving(save: unknown = unanswered) {
  const page = await openBook(bookPage('TO_READ'), { AddToShelf: save });
  await page.user.click(within(region('Move to')).getByRole('button', { name: 'Read' }));
  await pickADate(page.user);
  return page;
}

async function fromAnEarlierRead(save: unknown = unanswered) {
  // With two reads there is no “Edit dates”, so the question has the only finish date.
  const page = await openBook(bookPage('READ', [read('r-2', '2026-03-05'), read('r-1', '2025-02-14')]), {
    AddRead: save,
  });
  await page.user.click(screen.getByRole('button', { name: 'Add an earlier read' }));
  await pickADate(page.user);
  return page;
}

async function fromFinishing(save: unknown = unanswered) {
  const page = await openBook(bookPage('CURRENTLY_READING'), { FinishBook: save });
  await page.user.click(switchButton('Finish date', region('Finished?')));
  return page;
}

async function fromEditDates(save: unknown = unanswered) {
  return openBook(bookPage('READ', [read('r-1')]), { SetReadDates: save });
}

async function fromAReadBeingCorrected(save: unknown = unanswered) {
  const page = await openBook(bookPage('READ', [read('r-2', '2026-03-05'), read('r-1', '2025-02-14')]), {
    SetReadDates: save,
  });
  await page.user.click(screen.getByRole('button', { name: 'Change dates of the read finished Mar 5, 2026' }));
  await page.user.click(switchButton('Finish date'));
  await page.user.clear(yearBox('Finish date'));
  await page.user.selectOptions(monthList('Finish date'), 'Not sure');
  return page;
}

const PLACES = [
  ['a book found by searching', fromSearch, 'AddToShelf'],
  ['a book added by hand', fromAddingByHand, 'AddToShelf'],
  ['a book being moved to Read', fromMoving, 'AddToShelf'],
  ['an earlier read being added', fromAnEarlierRead, 'AddRead'],
  ['“Finished?”', fromFinishing, 'FinishBook'],
  ['“Edit dates”', fromEditDates, 'SetReadDates'],
  ['a read being corrected', fromAReadBeingCorrected, 'SetReadDates'],
] as const;

describe.each(PLACES)('the finish date of %s', (_place, open, operation) => {
  it('can be a year, sent with the Enter key', async () => {
    const { user, sent } = await open();

    await user.type(yearBox('Finish date'), '1998{Enter}');

    await waitFor(() => expect(sent(operation)).toEqual([expect.objectContaining({ dateRead: '1998' })]));
  });

  it('can be a month', async () => {
    const { user, sent } = await open();

    await user.selectOptions(monthList('Finish date'), 'June');
    await user.type(yearBox('Finish date'), '1998{Enter}');

    await waitFor(() => expect(sent(operation)).toEqual([expect.objectContaining({ dateRead: '1998-06' })]));
  });

  it('can be a day', async () => {
    const { user, sent } = await open();

    await user.type(await openDayBox(user, 'Finish date'), '1998-06-14{Enter}');

    await waitFor(() => expect(sent(operation)).toEqual([expect.objectContaining({ dateRead: '1998-06-14' })]));
  });

  it.each([
    ['a year that is not four digits', '98', '', 'The year needs four digits, like 1998'],
    ['a month without a year', '', '06', 'Enter the year that goes with the month'],
  ])('refuses %s beside the field, sending nothing', async (_problem, year, month, message) => {
    const { user, sent } = await open();

    await user.selectOptions(monthList('Finish date'), month);
    await user.type(yearBox('Finish date'), `${year}{Enter}`);

    expect(screen.getByRole('alert').textContent).toBe(message);
    const described = document.getElementById(yearBox('Finish date').getAttribute('aria-describedby')!);
    expect(described!.textContent).toBe(message);
    expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(yearBox('Finish date'));
    expect(sent(operation)).toEqual([]);
  });

  it('shows the API’s refusal of a future date beside the field, with focus on it', async () => {
    const { user } = await open(refusal(FUTURE_FINISH));

    await user.type(yearBox('Finish date'), '2999{Enter}');

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(FUTURE_FINISH));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(yearBox('Finish date').value).toBe('2999');
    expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(yearBox('Finish date'));
  });
});

describe('a problem beside a date', () => {
  it('goes when the field changes', async () => {
    const { user } = await fromMoving();
    await user.type(yearBox('Finish date'), '98{Enter}');

    await user.type(yearBox('Finish date'), '1');

    expect(screen.queryByRole('alert')).toBeNull();
    expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('false');
  });

  it('goes on switching', async () => {
    const { user } = await fromMoving();
    await user.type(yearBox('Finish date'), '98{Enter}');

    await user.click(switchButton('Finish date'));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['Save', fromMoving],
    ['I finished it', fromFinishing],
    ['Save dates', fromEditDates],
  ])('takes focus to the field when “%s” is pressed', async (button, open) => {
    const { user } = await open();
    await user.type(yearBox('Finish date'), '98');

    await user.click(screen.getByRole('button', { name: button }));

    expect(document.activeElement).toBe(yearBox('Finish date'));
  });

  it('is only beside the date it is about', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1')]));

    await user.type(yearBox('Start date'), '98{Enter}');

    expect(yearBox('Start date').getAttribute('aria-invalid')).toBe('true');
    expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('false');
  });

  it('stays when the other date is cleared', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1', '1998')]), { SetReadDates: unanswered });
    await user.type(yearBox('Start date'), '98{Enter}');

    await user.click(screen.getByRole('button', { name: 'I don’t remember' }));
    await user.click(screen.getByRole('button', { name: 'Clear it' }));

    expect(yearBox('Start date').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps its room on switching, so that nothing below moves up', async () => {
    const { user } = await fromMoving();
    await user.type(yearBox('Finish date'), '98{Enter}');
    const place = document.getElementById(yearBox('Finish date').getAttribute('aria-describedby')!)!;
    place.getBoundingClientRect = () => ({ height: 44 }) as DOMRect;

    await user.click(switchButton('Finish date'));

    expect(place.style.minHeight).toBe('44px');
  });

  it('is put beside the start date when the API says that one is in the future', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1')]), { SetReadDates: refusal(FUTURE_START) });
    await user.type(yearBox('Start date'), '2999');

    await user.type(yearBox('Finish date'), '2999{Enter}');

    await waitFor(() => expect(yearBox('Start date').getAttribute('aria-invalid')).toBe('true'));
    expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('false');
    expect(document.activeElement).toBe(yearBox('Start date'));
  });

  it.each([
    ['a book found by searching', fromSearch],
    ['a book added by hand', fromAddingByHand],
    ['a book being moved to Read', fromMoving],
    ['an earlier read being added', fromAnEarlierRead],
    ['“Finished?”', fromFinishing],
  ])('leaves focus with someone who has moved on while %s was saved', async (_place, open) => {
    let release: (value: unknown) => void = () => {};
    const { user } = await open(() => new Promise((resolve) => (release = resolve)));
    await user.type(yearBox('Finish date'), '2999{Enter}');
    const elsewhere = screen.getAllByRole('link')[0]!;
    elsewhere.focus();

    await act(async () => release(refusal(FUTURE_FINISH)));

    await waitFor(() => expect(yearBox('Finish date').getAttribute('aria-invalid')).toBe('true'));
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('switching between a month and a day', () => {
  it('keeps the month and year of a day, with focus on Year', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1', '1998-06-14')]));

    await user.click(screen.getByRole('button', { name: 'I only know the month or year: finish date' }));

    expect(yearBox('Finish date').value).toBe('1998');
    expect(monthList('Finish date').selectedOptions[0]!.textContent).toBe('June');
    expect(document.activeElement).toBe(yearBox('Finish date'));
  });

  it('asks for the day again on going back, with focus on it', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1', '1998-06-14')]));
    await user.click(switchButton('Finish date'));

    await user.click(screen.getByRole('button', { name: 'I know the exact day: finish date' }));

    expect(dayBox('Finish date').value).toBe('');
    expect(document.activeElement).toBe(dayBox('Finish date'));
  });

  it('keeps a typed year through the exact day and back', async () => {
    const { user } = await fromMoving();
    await user.type(yearBox('Finish date'), '1998');

    await user.click(switchButton('Finish date'));
    await user.click(switchButton('Finish date'));

    expect(yearBox('Finish date').value).toBe('1998');
  });

  it('sends nothing', async () => {
    const { user, calls } = await openBook(bookPage('READ', [read('r-1', '1998-06-14')]));

    await user.click(switchButton('Finish date'));

    expect(calls.map((call) => call.operationName)).not.toContain('SetReadDates');
  });

  it('makes a saved day less exact when saved', async () => {
    const { user, sent } = await openBook(bookPage('READ', [read('r-1', '1998-06-14')]), { SetReadDates: unanswered });
    await user.click(switchButton('Finish date'));

    await user.click(screen.getByRole('button', { name: 'Save dates' }));

    expect(sent('SetReadDates')).toEqual([{ readId: 'r-1', dateRead: '1998-06' }]);
  });
});

describe('a saved date', () => {
  it.each([
    ['1998', '1998', ''],
    ['1998-06', '1998', '06'],
  ])('of %s opens on the year and month', async (saved, year, month) => {
    await openBook(bookPage('READ', [read('r-1', saved)]));

    expect(yearBox('Finish date').value).toBe(year);
    expect(monthList('Finish date').value).toBe(month);
  });

  it('of a day opens on the day', async () => {
    await openBook(bookPage('READ', [read('r-1', '1998-06-14')]));

    expect(dayBox('Finish date').value).toBe('1998-06-14');
  });

  it('can be made a year by choosing “Not sure” for the month', async () => {
    const { user, sent } = await openBook(bookPage('READ', [read('r-1', '1998-06')]), { SetReadDates: unanswered });

    await user.selectOptions(monthList('Finish date'), 'Not sure');
    await user.click(screen.getByRole('button', { name: 'Save dates' }));

    expect(sent('SetReadDates')).toEqual([{ readId: 'r-1', dateRead: '1998' }]);
  });

  it('is not sent from fields that were emptied', async () => {
    const { user, sent } = await openBook(bookPage('READ', [read('r-1', '1998')]));

    await user.clear(yearBox('Finish date'));
    await user.click(screen.getByRole('button', { name: 'Save dates' }));

    expect(sent('SetReadDates')).toEqual([]);
  });

  it('that changed elsewhere shows in the form that fits it', async () => {
    const api = await openBook([
      bookPage('READ', [read('r-1', '1998')]),
      bookPage('READ', [read('r-1', '1998-06-14')]),
    ]);

    await act(() =>
      api.client.query({
        query: BookPageDocument,
        variables: { id: 'p-2', bookId: 'b-1' },
        fetchPolicy: 'network-only',
      }),
    );

    await waitFor(() => expect(dayBox('Finish date').value).toBe('1998-06-14'));
  });
});

describe('which form a date opens on', () => {
  it.each([
    ['searching', fromSearch],
    ['adding by hand', fromAddingByHand],
    ['moving to Read', fromMoving],
    ['adding an earlier read', fromAnEarlierRead],
  ])('is the month after %s, with focus on Year', async (_place, open) => {
    await open();

    expect(document.activeElement).toBe(yearBox('Finish date'));
  });

  it('is the month for a read with no date, with focus on Year', async () => {
    const { user } = await openBook(bookPage('READ', [read('r-1', '2025-02-14'), read('r-0')]));

    await user.click(screen.getByRole('button', { name: 'Add a date' }));

    expect(document.activeElement).toBe(yearBox('Finish date'));
    expect(yearBox('Start date').value).toBe('');
  });

  it('is the day for “Finished?”', async () => {
    await openBook(bookPage('CURRENTLY_READING'));

    expect(dayBox('Finish date', await findInPanel('Finished?', 'Finish date')).value).toBe('');
  });

  it('shows the whole day box to someone who tabs back to it', async () => {
    const { user } = await openBook(bookPage('CURRENTLY_READING'));
    const scope = await findInPanel('Finished?', 'Finish date');
    switchButton('Finish date', scope).focus();
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');

    await user.tab({ shift: true });

    expect(scroll.mock.contexts).toEqual([dayBox('Finish date', scope)]);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    scroll.mockRestore();
  });

  it('is the day for the start of a book being read', async () => {
    await openBook(bookPage('CURRENTLY_READING'));

    expect(dayBox('Start date', await findInPanel('Edit dates', 'Start date')).value).toBe('');
  });

  it('is the month for the missing start of a book on Read', async () => {
    await openBook(bookPage('READ', [read('r-1', '2025-02-14')]));

    expect(yearBox('Start date').value).toBe('');
  });
});

// happy-dom never sets `badInput`, which is all a browser says about a half-typed date: its value stays empty.
const halfType = (input: HTMLInputElement) => Object.defineProperty(input, 'validity', { value: { badInput: true } });
const HALF_TYPED = 'Finish the date, or empty it';

describe('a half-typed day', () => {
  it.each([
    ['“Finished?”', () => openBook(bookPage('CURRENTLY_READING'), { FinishBook: unanswered }), 'I finished it'],
    ['the finish question', fromMoving, 'Save'],
    ['“Edit dates”, with nothing else touched', () => openBook(bookPage('READ', [read('r-1')])), 'Save dates'],
  ])('is said beside the field in %s, sending nothing', async (_place, open, button) => {
    const { user, calls } = await open();
    const input = await openDayBox(user, 'Finish date');
    halfType(input);
    const before = calls.length;

    await user.click(screen.getByRole('button', { name: button }));

    expect(screen.getByRole('alert').textContent).toBe(HALF_TYPED);
    expect(document.activeElement).toBe(input);
    expect(calls).toHaveLength(before);
  });

  it('stops the other date from being saved without it', async () => {
    const { user, sent } = await openBook(bookPage('READ', [read('r-1')]), { SetReadDates: unanswered });
    await user.type(yearBox('Start date'), '1998');
    halfType(await openDayBox(user, 'Finish date'));

    await user.click(screen.getByRole('button', { name: 'Save dates' }));

    expect(screen.getByRole('alert').textContent).toBe(HALF_TYPED);
    expect(sent('SetReadDates')).toEqual([]);
  });

  it('is said in a read being corrected', async () => {
    const { user, sent } = await openBook(bookPage('READ', [read('r-2', '2026-03-05'), read('r-1', '2025-02-14')]));
    await user.click(screen.getByRole('button', { name: 'Change dates of the read finished Mar 5, 2026' }));
    halfType(await openDayBox(user, 'Start date'));

    await user.click(screen.getByRole('button', { name: 'Save dates' }));

    expect(screen.getByRole('alert').textContent).toBe(HALF_TYPED);
    expect(sent('SetReadDates')).toEqual([]);
  });
});

describe('“Finished?” switched to the exact day and left empty', () => {
  it('asks for the day instead of saving today', async () => {
    const { user, sent } = await fromFinishing();
    await user.selectOptions(monthList('Finish date'), 'June');
    await user.type(yearBox('Finish date'), '1998');
    await user.click(switchButton('Finish date'));

    await user.click(screen.getByRole('button', { name: 'I finished it' }));

    expect(screen.getByRole('alert').textContent).toBe('Pick the day, or go back to the month and year');
    expect(document.activeElement).toBe(dayBox('Finish date'));
    expect(sent('FinishBook')).toEqual([]);
  });
});

describe('a problem off the screen', () => {
  const scrolledToShow = () => {
    const shown: string[] = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      if (this.classList.contains('below-header')) shown.push(this.textContent!);
    });
    return shown;
  };
  afterEach(() => void vi.restoreAllMocks());

  it.each([
    ['“Edit dates”', fromEditDates, 'Save dates'],
    ['“Finished?”', fromFinishing, 'I finished it'],
    ['the finish question', fromMoving, 'Save'],
  ])('is brought into view with its field in %s, when found before sending', async (_place, open, button) => {
    const { user } = await open();
    await user.type(yearBox('Finish date'), '98');
    const shown = scrolledToShow();

    await user.click(screen.getByRole('button', { name: button }));

    expect(shown.at(-1)).toContain('The year needs four digits');
  });

  it.each(PLACES)('is brought into view with its field for %s, when the API refuses the date', async (_place, open) => {
    const { user } = await open(refusal(FUTURE_FINISH));
    const shown = scrolledToShow();

    await user.type(yearBox('Finish date'), '2999{Enter}');

    await waitFor(() => expect(shown.at(-1)).toContain(FUTURE_FINISH));
  });
});

describe('“I finished it” in the month form', () => {
  it('still means today with nothing entered', async () => {
    const { user, sent } = await fromFinishing();

    await user.click(screen.getByRole('button', { name: 'I finished it' }));

    expect(sent('FinishBook')).toEqual([{ shelfEntryId: 'e-1', dateRead: null }]);
  });
});
