import { ApolloProvider } from '@apollo/client/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { dayBox, findInPanel, openDayBox, region } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishDay, finishGoal, finishReads, nextBooks, TODAY } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const session = createParentSession();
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
  return { api, router, user: userEvent.setup() };
};

const saved = (over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'READ',
  rating: null,
  review: null,
  dateStarted: null,
  dateAdded: '2026-01-01',
  dateRead: TODAY,
  readCount: 1,
  currentPage: null,
  currentPercent: null,
  reads:
    over.shelf && over.shelf !== 'READ'
      ? []
      : [{ __typename: 'Read', id: 'r-1', dateStarted: null, dateRead: 'dateRead' in over ? over.dateRead : TODAY }],
  ...over,
});

const onShelf = (id: string, title: string, over: Record<string, unknown>) => ({
  ...saved(over),
  id: `e-${id}`,
  book: {
    __typename: 'Book',
    id: `b-${id}`,
    sourceId: `s-${id}`,
    title,
    subtitle: null,
    authors: ['Ann Lee'],
    pages: null,
    releaseYear: null,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
    description: null,
  },
});

const waiting = (id: string, title: string) => onShelf(id, title, { shelf: 'TO_READ', dateRead: null });

const bookPage = (entry: Record<string, unknown> = {}) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: onShelf('1', 'Dog Man', { shelf: 'CURRENTLY_READING', dateRead: null, ...entry }),
    },
  },
});

const PATH = '/p/p-2/book/b-1';
const finishing = (over: Record<string, unknown> = {}) => ({ data: { finishBook: saved(over) } });
const moving = (over: Record<string, unknown> = {}) => ({ data: { addToShelf: onShelf('1', 'Dog Man', over) } });
const refused = { errors: [{ message: 'Not that day', extensions: { code: 'BAD_USER_INPUT' } }] };

const heading = () => screen.findByRole('heading', { name: /^You finished Dog Man ?!$/ });
const noCard = () => expect(screen.queryByRole('heading', { name: /you finished/i })).toBeNull();
const card = async () => within((await heading()).closest('section')!);

const never = () => new Promise<never>(() => {});
const sent = (api: ReturnType<typeof fakeApi>, operationName: string) =>
  api.calls.filter((call) => call.operationName === operationName);
const isHidden = (element: HTMLElement) => element.closest('[style*="visibility: hidden"]') !== null;
const shown = (text: string) => waitFor(() => expect(isHidden(screen.getByText(text))).toBe(false));
const finishIt = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'I finished it' }));
const panel = (name: string) => within(screen.getByRole('region', { name }));
const moveToRead = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole('region', { name: 'Move to' });
  await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
};

const moveBack = async (user: ReturnType<typeof userEvent.setup>, shelf: string) => {
  await user.click(panel('Move to').getByRole('button', { name: shelf }));
  await user.click(panel('Move to').getByRole('button', { name: 'Move it' }));
};

const finished = async (
  handlers: Parameters<typeof fakeApi>[0] = {},
  entry: { rating?: number; shelf?: string } = {},
  others: unknown[] = [],
) => {
  const page = renderAt(PATH, {
    BookPage: bookPage(entry),
    NextBooks: nextBooks(...others),
    FinishBook: finishing({ rating: entry.rating ?? null }),
    ...handlers,
  });
  await finishIt(page.user);
  await heading();
  return page;
};

const settled = async (api: ReturnType<typeof fakeApi>, operationName: string) => {
  await waitFor(() => expect(api.calls.map((call) => call.operationName)).toContain(operationName));
  await waitFor(() => {
    expect(panel('Move to').getAllByRole('button').every(isOn)).toBe(true);
  });
};

const isOn = (button: HTMLElement) => button.getAttribute('aria-disabled') !== 'true';

describe('the card for a finished book', () => {
  describe('appears', () => {
    it('after “I finished it” from Reading now, in place of the Finish panel', async () => {
      await finished();
      expect(screen.queryByRole('region', { name: 'Finished?' })).toBeNull();
    });

    it('after “I finished it” with today picked', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage(), FinishBook: finishing() });
      await user.type(dayBox('Finish date', await findInPanel('Finished?', 'Finish date')), TODAY);
      await finishIt(user);
      await heading();
    });

    it('after “Just now” for a book sent to Read', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage({ shelf: 'TO_READ' }), AddToShelf: moving() });
      await moveToRead(user);
      await user.click(screen.getByRole('button', { name: 'Just now' }));
      await heading();
    });
  });

  describe('does not appear', () => {
    it('for a date picked before today', async () => {
      const { api, user } = renderAt(PATH, { BookPage: bookPage(), FinishBook: finishing({ dateRead: '2026-12-14' }) });
      await user.type(dayBox('Finish date', await findInPanel('Finished?', 'Finish date')), '2026-12-14');
      await finishIt(user);
      await settled(api, 'FinishBook');
      noCard();
    });

    it('for “A while ago”', async () => {
      const { api, user } = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'TO_READ' }),
        AddToShelf: moving({ dateRead: null }),
      });
      await moveToRead(user);
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await settled(api, 'AddToShelf');
      noCard();
    });

    it('when a book with an earlier finish date goes back to Read', async () => {
      const { api, user } = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'TO_READ', dateRead: '2004-06-01' }),
        AddToShelf: moving({ dateRead: '2004-06-01' }),
      });
      await moveToRead(user);
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await settled(api, 'AddToShelf');
      noCard();
    });

    it('after a change in the “Edit dates” panel', async () => {
      const { api, user } = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ' }),
        SetReadDates: { data: { setReadDates: saved() } },
      });
      await user.type(await openDayBox(user, 'Finish date', await findInPanel('Edit dates', 'Finish date')), TODAY);
      await user.click(screen.getByRole('button', { name: 'Save dates' }));
      await settled(api, 'SetReadDates');
      noCard();
    });

    it('when the same page is visited again', async () => {
      const { router, user } = await finished({ BookPage: [bookPage(), bookPage({ shelf: 'READ', dateRead: TODAY })] });
      await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));
      await router.navigate(PATH);
      await screen.findByRole('heading', { name: 'Dog Man' });
      noCard();
    });

    it('once the book is moved off Read and back without a new date', async () => {
      const { user } = await finished({
        AddToShelf: [moving({ shelf: 'TO_READ' }), moving({ dateRead: '2004-06-01' })],
      });
      await moveBack(user, 'Want to read');
      await waitFor(noCard);
      await waitFor(() => expect(isOn(panel('Move to').getByRole('button', { name: 'Read' }))).toBe(true));
      await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await findInPanel('Edit dates', 'Finish date');
      noCard();
    });
  });

  describe('after a refused save', () => {
    const refuse = async () => {
      const page = renderAt(PATH, { BookPage: bookPage(), FinishBook: refused });
      await finishIt(page.user);
      await screen.findByRole('alert');
      return page;
    };

    it('shows the reason in the Finish panel and no card', async () => {
      await refuse();
      expect(panel('Finished?').getByRole('alert').textContent).toContain('Not that day');
      noCard();
    });

    it('keeps focus in the Finish panel', async () => {
      await refuse();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'I finished it' }));
    });

    it('keeps focus in the “Move to” panel after a move from there', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage({ shelf: 'TO_READ' }), AddToShelf: refused });
      await moveToRead(user);
      await user.click(screen.getByRole('button', { name: 'Just now' }));
      await screen.findByRole('alert');
      expect(screen.getByRole('region', { name: 'Move to' }).contains(document.activeElement)).toBe(true);
      noCard();
    });
  });

  describe('focus', () => {
    it('goes to the card’s heading', async () => {
      await finished();
      expect(document.activeElement).toBe(await heading());
    });

    it('goes to the book’s title on Close, which removes the card', async () => {
      const { user } = await finished();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      noCard();
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Dog Man' }));
    });
  });

  describe('goal', () => {
    it('shows the count moving up', async () => {
      await finished({ FinishGoal: [finishGoal(3), finishGoal(4)] });
      await shown('2026 goal: up from 3 to 4 of 10 books');
      expect(screen.queryByText('You reached your goal!')).toBeNull();
    });

    it('says when this book reached it', async () => {
      await finished({ FinishGoal: [finishGoal(9), finishGoal(10)] });
      await shown('You reached your goal!');
    });

    it('does not say so for a goal already passed', async () => {
      await finished({ FinishGoal: [finishGoal(10), finishGoal(11)] });
      await shown('2026 goal: up from 10 to 11 of 10 books');
      expect(screen.queryByText('You reached your goal!')).toBeNull();
    });

    it('is left out for a reader with no goal', async () => {
      await finished();
      expect((await card()).queryByText(/goal/i)).toBeNull();
    });

    it.each([
      ['the book does not count toward it', finishGoal(3)],
      ['the count moved by more than this book', finishGoal(5)],
      ['the target changed meanwhile', finishGoal(4, 12)],
      ['it cannot be read again', refused],
    ])('keeps its place but shows nothing when %s', async (_when, after) => {
      const { api } = await finished({ FinishGoal: [finishGoal(3), after] });
      await waitFor(() => expect(sent(api, 'FinishGoal')).toHaveLength(2));
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(isHidden(screen.getByText(/goal:/))).toBe(true);
    });

    it('keeps a hidden place for the expected line while the goal is being read', async () => {
      await finished({ FinishGoal: [finishGoal(9), never] });
      expect(isHidden(screen.getByText('2026 goal: up from 9 to 10 of 10 books'))).toBe(true);
      expect(isHidden(screen.getByText('You reached your goal!'))).toBe(true);
    });

    it('is left out, and the card still appears, when the goal cannot be read', async () => {
      await finished({
        FinishGoal: () => {
          throw new Error('offline');
        },
      });
      expect((await card()).queryByText(/goal/i)).toBeNull();
    });

    it('still shows the card when today could not be read before the save', async () => {
      await finished({ FinishDay: [refused, finishDay()] });
    });
  });

  describe('a goal read still unanswered when the same book is finished again', () => {
    const finishTwice = async (...secondFinishReads: unknown[]) => {
      let answer = () => {};
      const late = () => new Promise((resolve) => void (answer = () => resolve(finishGoal(4))));
      const { user } = await finished({
        FinishGoal: [finishGoal(3), late, ...secondFinishReads],
        AddToShelf: moving({ shelf: 'CURRENTLY_READING', dateRead: null }),
      });
      await moveBack(user, 'Reading now');
      await finishIt(user);
      await screen.findByRole('heading', { name: /you finished/i }, { timeout: 2000 });

      await act(async () => {
        answer();
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };

    it('adds no goal to a card that kept no place for one', async () => {
      await finishTwice(never);
      expect(screen.queryByText(/goal:/)).toBeNull();
    });

    it('leaves the place kept in the new card as it is', async () => {
      await finishTwice(finishGoal(5), never);
      expect(isHidden(screen.getByText('2026 goal: up from 5 to 6 of 10 books'))).toBe(true);
    });
  });

  describe('when a read before the save stalls', () => {
    afterEach(() => void vi.useRealTimers());

    const after =
      <Reply,>(milliseconds: number, reply: Reply) =>
      () =>
        new Promise<Reply>((resolve) => setTimeout(resolve, milliseconds, reply));
    const wait = (milliseconds: number) => act(() => vi.advanceTimersByTimeAsync(milliseconds));

    const press = async (handlers: Parameters<typeof fakeApi>[0]) => {
      const page = renderAt(PATH, { BookPage: bookPage(), FinishBook: finishing(), ...handlers });
      const button = await screen.findByRole('button', { name: 'I finished it' });
      vi.useFakeTimers();
      fireEvent.click(button);
      return { ...page, button };
    };

    it.each([
      ['the date', { FinishDay: [never, finishDay()] }],
      ['the goal', { FinishGoal: never }],
      ['both', { FinishDay: [never, finishDay()], FinishGoal: never }],
      ['Want to read', { NextBooks: never }],
    ])('sends the save after a second when %s never answers', async (_which, handlers) => {
      const { api } = await press(handlers);
      await wait(999);
      expect(sent(api, 'FinishBook')).toHaveLength(0);

      await wait(1);
      expect(sent(api, 'FinishBook')).toHaveLength(1);

      await wait(0);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
    });

    it('leaves out a goal that answers too late to be sure it is from before the save', async () => {
      const { api } = await press({ FinishGoal: [after(1500, finishGoal(3)), finishGoal(4)] });
      await wait(2000);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
      expect(screen.queryByText(/goal:/)).toBeNull();
      expect(sent(api, 'FinishGoal')).toHaveLength(1);
    });

    it('shows the card when every request takes a little over a second', async () => {
      await press({
        FinishDay: after(1200, finishDay()),
        FinishGoal: after(1200, finishGoal(3)),
        FinishBook: after(1200, finishing()),
      });
      await wait(2300);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
    });

    it('uses a late first answer for the date when reading it again stalls', async () => {
      await press({ FinishDay: [after(1500, finishDay()), never] });
      await wait(1600);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
    });

    it('waits for the second read of the date when the first fails late', async () => {
      await press({ FinishDay: [after(1300, refused), after(600, finishDay())] });
      await wait(1700);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
    });

    it('gives up on the card when the date cannot be read after the save either', async () => {
      await press({ FinishDay: never });
      await wait(2000);
      noCard();
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Dog Man' }));
      expect(isOn(panel('Move to').getByRole('button', { name: 'Want to read' }))).toBe(true);
    });

    it('opens the card with no next books when Want to read never answers', async () => {
      await press({ NextBooks: never });
      await wait(1000);
      const card = within(screen.getByRole('heading', { name: /you finished/i }).closest('section')!);
      expect(card.queryByRole('list')).toBeNull();
      expect(card.queryByRole('link', { name: 'Find a book' })).toBeNull();
    });

    it('adds no next books to the card when they answer too late', async () => {
      await press({ NextBooks: after(1500, nextBooks(waiting('2', 'Second'))) });
      await wait(2000);
      expect(screen.getByRole('heading', { name: /you finished/i })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /start reading second/i })).toBeNull();
    });

    it('saves a press once', async () => {
      const { api, button } = await press({ FinishDay: [never, finishDay()] });
      fireEvent.click(button);
      await wait(2000);
      expect(sent(api, 'FinishBook')).toHaveLength(1);
    });
  });

  describe('a change in “Edit dates”', () => {
    const changed = (over: Record<string, unknown>) => ({ data: { setReadDates: saved(over) } });

    const changeDate = async (
      user: ReturnType<typeof userEvent.setup>,
      name: 'Start date' | 'Finish date',
      date: string,
    ) => {
      const input = await openDayBox(user, name, region('Edit dates'));
      await user.clear(input);
      await user.type(input, date);
      await user.click(panel('Edit dates').getByRole('button', { name: 'Save dates' }));
    };

    const clearFinishDate = async (user: ReturnType<typeof userEvent.setup>) => {
      const group = within(panel('Edit dates').getByRole('group', { name: 'Finish date' }));
      await user.click(group.getByRole('button', { name: 'I don’t remember' }));
      await user.click(panel('Edit dates').getByRole('button', { name: 'Clear it' }));
    };

    const panelHoldsFocus = () => screen.getByRole('region', { name: 'Edit dates' }).contains(document.activeElement);

    it('of the finish date closes the card and keeps focus in the panel', async () => {
      const { user } = await finished({ SetReadDates: changed({ dateRead: '2026-12-01' }) });
      await changeDate(user, 'Finish date', '2026-12-01');
      await waitFor(noCard);
      expect(panelHoldsFocus()).toBe(true);
    });

    it('that clears the finish date closes the card and keeps focus in the panel', async () => {
      const { user } = await finished({ SetReadDates: changed({ dateRead: null }) });
      await clearFinishDate(user);
      await waitFor(noCard);
      expect(panelHoldsFocus()).toBe(true);
    });

    it('that is refused leaves the card', async () => {
      const { user } = await finished({ SetReadDates: refused });
      await clearFinishDate(user);
      await panel('Edit dates').findByRole('alert');
      expect(await heading()).toBeTruthy();
    });

    it('of only the start date leaves the card', async () => {
      const { user } = await finished({ SetReadDates: changed({ dateStarted: '2026-12-01' }) });
      await changeDate(user, 'Start date', '2026-12-01');
      await panel('Edit dates').findByText('Start date saved');
      expect(await heading()).toBeTruthy();
    });

    const clearOnBarelyScrolledPage = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const page = await finished({ SetReadDates: changed({ dateRead: null }), ...handlers });
      const place = (await heading()).closest('section')!.parentElement!;
      Object.defineProperty(place, 'offsetHeight', { value: 500 });
      window.scrollTo(0, 100);
      await clearFinishDate(page.user);
      await waitFor(noCard);
      return { ...page, place };
    };

    it('keeps the height of the card that the page cannot scroll up by', async () => {
      const { place } = await clearOnBarelyScrolledPage();
      expect(place.style.height).toBe('400px');
    });

    it('gives up the kept height when the book is moved, also once it is back on Read', async () => {
      const { user, place } = await clearOnBarelyScrolledPage({
        AddToShelf: [moving({ shelf: 'TO_READ', dateRead: null }), moving({ dateRead: null })],
      });
      await moveBack(user, 'Want to read');
      await waitFor(() => expect(place.isConnected).toBe(false));

      await waitFor(() => expect(isOn(panel('Move to').getByRole('button', { name: 'Read' }))).toBe(true));
      await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await findInPanel('Edit dates', 'Finish date');
      expect(document.querySelector('.finished-place')).toBeNull();
    });
  });

  describe('stars', () => {
    const rated = { data: { rateBook: saved({ rating: 4 }) } };

    const ratingPanel = () => screen.queryByRole('region', { name: 'Rating' });

    it('saves a rating and shows it in the card', async () => {
      const { user } = await finished({ RateBook: rated });
      const stars = await card();
      await user.click(stars.getByRole('button', { name: '4 stars' }));
      await waitFor(() =>
        expect(stars.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'),
      );
      expect(document.activeElement).toBe(stars.getByRole('button', { name: '4 stars' }));
    });

    it('are the only set on the page while the card asks', async () => {
      await finished();
      expect(screen.getAllByRole('button', { name: '4 stars' })).toHaveLength(1);
      expect(ratingPanel()).toBeNull();
    });

    it('come back in the Rating panel, with the rating given, when the card closes', async () => {
      const { user } = await finished({ RateBook: rated });
      const stars = await card();
      await user.click(stars.getByRole('button', { name: '4 stars' }));
      await stars.findByText('Rating saved');
      await user.click(stars.getByRole('button', { name: 'Close' }));
      expect(panel('Rating').getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('come back in the Rating panel when the book is moved off Read', async () => {
      const { user } = await finished({ AddToShelf: moving({ shelf: 'TO_READ', dateRead: null }) });
      await moveBack(user, 'Want to read');
      await waitFor(noCard);
      expect(ratingPanel()).toBeTruthy();
    });

    it('come back in the Rating panel when a finish date closes the card', async () => {
      const { user } = await finished({ SetReadDates: { data: { setReadDates: saved({ dateRead: null }) } } });
      const group = within(panel('Edit dates').getByRole('group', { name: 'Finish date' }));
      await user.click(group.getByRole('button', { name: 'I don’t remember' }));
      await user.click(panel('Edit dates').getByRole('button', { name: 'Clear it' }));
      await waitFor(noCard);
      expect(ratingPanel()).toBeTruthy();
    });

    it('stay out of the Rating panel while a refused finish date leaves the card', async () => {
      const { user } = await finished({ SetReadDates: refused });
      const group = within(panel('Edit dates').getByRole('group', { name: 'Finish date' }));
      await user.click(group.getByRole('button', { name: 'I don’t remember' }));
      await user.click(panel('Edit dates').getByRole('button', { name: 'Clear it' }));
      await panel('Edit dates').findByRole('alert');
      expect(ratingPanel()).toBeNull();
    });

    it('leave the other panels as they were while the Rating panel is away', async () => {
      const { user } = await finished();
      const review = screen.getByRole('region', { name: 'Review' });
      await user.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.getByRole('region', { name: 'Review' })).toBe(review);
    });

    it('says in the card why a rating was refused', async () => {
      const { user } = await finished({ RateBook: refused });
      const stars = await card();
      await user.click(stars.getByRole('button', { name: '4 stars' }));
      expect((await stars.findByRole('alert')).textContent).toContain('Not that day');
    });

    it('are not offered for a book that already has a rating, which keeps the Rating panel', async () => {
      await finished({}, { rating: 3 });
      expect((await card()).queryByRole('button', { name: '4 stars' })).toBeNull();
      expect(panel('Rating').getByRole('button', { name: '3 stars' }).getAttribute('aria-pressed')).toBe('true');
    });
  });

  describe('next book', () => {
    const four = [waiting('2', 'Second'), waiting('3', 'Third'), waiting('4', 'Fourth'), waiting('5', 'Fifth')];
    const started = { data: { addToShelf: saved({ id: 'e-2', shelf: 'CURRENTLY_READING', dateRead: null }) } };

    it('offers the first three from Want to read, in the shelf’s order', async () => {
      await finished({}, {}, four);
      const buttons = await (await card()).findAllByRole('button', { name: /start reading/i });
      expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
        'Start reading Second',
        'Start reading Third',
        'Start reading Fourth',
      ]);
    });

    it('asks for Want to read at the press, before the save', async () => {
      const page = renderAt(PATH, { BookPage: bookPage(), NextBooks: nextBooks(...four), FinishBook: finishing() });
      await screen.findByRole('button', { name: 'I finished it' });
      expect(sent(page.api, 'NextBooks')).toHaveLength(0);
      await finishIt(page.user);
      await screen.findByRole('button', { name: 'Start reading Second' });
      const names = page.api.calls.map((call) => call.operationName);
      expect(names.indexOf('NextBooks')).toBeLessThan(names.indexOf('FinishBook'));
      expect(page.api.variables[names.indexOf('NextBooks')]).toEqual({ id: 'p-2' });
    });

    it.each([1, 2, 3])('offers all %i when Want to read has no more', async (count) => {
      await finished({}, {}, four.slice(0, count));
      expect((await card()).getAllByRole('button', { name: /start reading/i })).toHaveLength(count);
    });

    it('never offers the book just finished, and still offers three others', async () => {
      await finished({}, {}, [waiting('1', 'Dog Man'), ...four]);
      const buttons = (await card()).getAllByRole('button', { name: /start reading/i });
      expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
        'Start reading Second',
        'Start reading Third',
        'Start reading Fourth',
      ]);
    });

    it('offers “Find a book” when only the book just finished was waiting', async () => {
      await finished({}, {}, [waiting('1', 'Dog Man')]);
      const shown = await card();
      expect(shown.getByRole('link', { name: 'Find a book' })).toBeTruthy();
      expect(shown.queryByRole('button', { name: /start reading/i })).toBeNull();
    });

    it('offers neither books nor “Find a book” when they cannot be read, and the card still works', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user } = await finished({ NextBooks: refused, RateBook: { data: { rateBook: saved({ rating: 4 }) } } });
      const shown = await card();
      expect(logged).toHaveBeenCalledWith(
        'Could not read Want to read, so the card suggests no next book',
        expect.anything(),
      );
      expect(shown.queryByRole('list')).toBeNull();
      expect(shown.queryByRole('button', { name: /start reading/i })).toBeNull();
      expect(shown.queryByRole('link', { name: 'Find a book' })).toBeNull();
      expect(shown.queryByRole('alert')).toBeNull();
      await user.click(shown.getByRole('button', { name: '4 stars' }));
      await waitFor(() =>
        expect(shown.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'),
      );
      logged.mockRestore();
    });

    it('starts one, keeps its row and moves focus to its link', async () => {
      const { api, user } = await finished({ AddToShelf: started }, {}, four);
      await user.click(await (await card()).findByRole('button', { name: 'Start reading Second' }));
      const link = await screen.findByRole('link', { name: 'Open Second' });
      expect(link.getAttribute('href')).toBe('/p/p-2/book/b-2');
      expect(document.activeElement).toBe(link);
      const sent = api.variables[api.calls.findIndex((call) => call.operationName === 'AddToShelf')];
      expect(sent).toEqual({ profileId: 'p-2', bookId: 'b-2', shelf: 'CURRENTLY_READING', seenRead: null });
    });

    it('leaves focus on a star pressed after a book was started', async () => {
      const { user } = await finished(
        { AddToShelf: started, RateBook: { data: { rateBook: saved({ rating: 4 }) } } },
        {},
        four,
      );
      const shown = await card();
      await user.click(await shown.findByRole('button', { name: 'Start reading Second' }));
      await screen.findByRole('link', { name: 'Open Second' });
      await user.click(shown.getByRole('button', { name: '4 stars' }));
      await waitFor(() =>
        expect(shown.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'),
      );
      expect(document.activeElement).toBe(shown.getByRole('button', { name: '4 stars' }));
    });

    it('says beside the book why starting it was refused', async () => {
      const { user } = await finished({ AddToShelf: refused }, {}, four);
      const row = (await (await card()).findByRole('button', { name: 'Start reading Second' })).closest('li')!;
      await user.click(within(row).getByRole('button'));
      expect((await within(row).findByRole('alert')).textContent).toContain('Not that day');
    });

    it('does not carry the card to the next book’s page', async () => {
      const secondPage = { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: four[0] } } };
      const BookPage = ({ bookId }: Record<string, unknown>) => (bookId === 'b-2' ? secondPage : bookPage());
      const { user } = await finished({ BookPage, AddToShelf: started }, {}, four);
      await user.click(await (await card()).findByRole('button', { name: 'Start reading Second' }));
      await user.click(await screen.findByRole('link', { name: 'Open Second' }));
      await screen.findByRole('heading', { name: 'Second' });
      noCard();
    });

    it('offers “Find a book” when nothing is waiting', async () => {
      await finished();
      expect((await (await card()).findByRole('link', { name: 'Find a book' })).getAttribute('href')).toBe(
        '/p/p-2/search',
      );
    });
  });

  describe('from search and manual add', () => {
    const fromSearch = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const page = renderAt('/p/p-2/search', {
        ...handlers,
        SearchShelf: { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf: [] } } },
        SearchBooks: {
          data: {
            searchBooks: [
              {
                __typename: 'Book',
                sourceId: 's-1',
                title: 'Dog Man',
                authors: ['Ann Lee'],
                pages: null,
                releaseYear: null,
                coverUrl: null,
                seriesName: null,
                seriesPosition: null,
              },
            ],
          },
        },
        ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
        AddToShelf: moving(),
      });
      await page.user.type(screen.getByLabelText(/title, author or isbn/i), 'dog');
      await page.user.click(screen.getByRole('button', { name: 'Search' }));
      await page.user.click(await screen.findByRole('button', { name: 'Read' }));
      await page.user.click(screen.getByRole('button', { name: 'Just now' }));
      await heading();
      return page;
    };

    const fromManualAdd = async (handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const page = renderAt('/p/p-2/add', {
        ...handlers,
        AddManualBook: { data: { addManualBook: { __typename: 'Book', id: 'b-1' } } },
        AddToShelf: moving(),
      });
      await page.user.type(screen.getByLabelText('Title'), 'Dog Man');
      await page.user.type(screen.getByLabelText(/^authors/i), 'Ann Lee');
      await page.user.selectOptions(screen.getByLabelText('Shelf'), 'Read');
      await page.user.click(screen.getByRole('button', { name: 'Add book' }));
      await page.user.click(screen.getByRole('button', { name: 'Just now' }));
      await heading();
      return page;
    };

    it.each([
      ['search', fromSearch],
      ['manual add', fromManualAdd],
    ])('replaces the “Added to” message on %s, with no next book', async (_name, open) => {
      const { api } = await open();
      const shown = await card();
      expect(sent(api, 'NextBooks')).toHaveLength(0);
      expect(screen.queryByText('Added to Read')).toBeNull();
      expect(screen.queryByText(/^Added “/)).toBeNull();
      expect(shown.queryByRole('link', { name: 'Find a book' })).toBeNull();
      expect(shown.getByRole('button', { name: '1 star' })).toBeTruthy();
    });

    it.each([
      ['search', fromSearch],
      ['manual add', fromManualAdd],
    ])('keeps the rating chosen last on %s, sending the two one after the other', async (_name, open) => {
      let answerFirst: () => void = () => {};
      const first = new Promise(
        (resolve) => (answerFirst = () => resolve({ data: { rateBook: saved({ rating: 3 }) } })),
      );
      const { api, user } = await open({ RateBook: [() => first, { data: { rateBook: saved({ rating: 5 }) } }] });
      const shown = await card();
      const ratings = () =>
        api.calls.flatMap((call, i) => (call.operationName === 'RateBook' ? [api.variables[i]!.rating] : []));

      await user.click(shown.getByRole('button', { name: '3 stars' }));
      await user.click(shown.getByRole('button', { name: '5 stars' }));
      expect(ratings()).toEqual([3]);
      expect(shown.queryByText('Rating saved')).toBeNull();

      await act(async () => answerFirst());
      expect(await shown.findByText('Rating saved')).toBeTruthy();
      expect(ratings()).toEqual([3, 5]);
      expect(shown.getByRole('button', { name: '5 stars' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('returns focus to the hit’s title on Close', async () => {
      const { user } = await fromSearch();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      noCard();
      expect(document.activeElement?.textContent).toBe('Dog Man');
    });

    it('returns focus to the title box on Close', async () => {
      const { user } = await fromManualAdd();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      noCard();
      expect(document.activeElement).toBe(screen.getByLabelText('Title'));
    });
  });
});
