import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { dayBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads, TODAY } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

const read = (id: string, dateRead: string | null = null) => ({ __typename: 'Read', id, dateStarted: null, dateRead });

const entryFields = (over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'CURRENTLY_READING',
  rating: null,
  review: null,
  dateStarted: null,
  dateRead: null,
  readCount: 0,
  currentPage: null,
  currentPercent: null,
  reads: over.shelf === 'READ' ? [read('r-1', over.dateRead as string)] : [],
  ...over,
});

const bookPage = (over: Record<string, unknown> = {}) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: {
        ...entryFields(over),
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

const reply = (name: string, over: Record<string, unknown> = {}) => ({ data: { [name]: entryFields(over) } });
const failure = { errors: [{ message: 'Not that one', extensions: { code: 'BAD_USER_INPUT' } }] };
const unreachable = () => {
  throw new TypeError('Failed to fetch');
};
const held = () => {
  let release: (value: unknown) => void = () => {};
  const answer = new Promise((resolve) => (release = resolve));
  return { handler: () => answer, release };
};

const PATH = '/p/p-2/book/b-1';
let router: ReturnType<typeof createMemoryRouter>;

const open = async (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  router = createMemoryRouter(routes[0]!.children!, { initialEntries: [PATH] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  await screen.findByRole('heading', { name: 'Dog Man' });
  return { api, user: userEvent.setup() };
};

type User = ReturnType<typeof userEvent.setup>;

const button = (name: string) => screen.getByRole('button', { name });
const panel = (name: string) => within(screen.getByRole('region', { name }));
const said = (name: string) => panel(name).getByRole('status').textContent;
const names = (api: ReturnType<typeof fakeApi>) =>
  api.calls.map((call) => call.operationName).filter((name) => name !== 'BookPage' && name !== 'ReadingProgress');
const reviewBox = () => screen.getByLabelText(/what did you think/i) as HTMLTextAreaElement;
const pageBox = () => screen.getByLabelText(/i’m on page/i) as HTMLInputElement;

const saveReview = async (user: User, text: string) => {
  await user.clear(reviewBox());
  await user.type(reviewBox(), text);
  await user.click(button('Save review'));
};
const savePage = async (user: User, text: string) => {
  await user.type(pageBox(), text);
  await user.click(button('Save page'));
};

describe('after a save that works', () => {
  it.each([
    [
      'Rating saved',
      'Rating',
      { RateBook: reply('rateBook', { rating: 4 }) },
      {},
      (user: User) => user.click(button('4 stars')),
    ],
    [
      'Rating cleared',
      'Rating',
      { RateBook: reply('rateBook') },
      { rating: 4 },
      (user: User) => user.click(button('Clear rating')),
    ],
    [
      'Review saved',
      'Review',
      { ReviewBook: reply('reviewBook', { review: 'Fun' }) },
      {},
      (user: User) => saveReview(user, 'Fun'),
    ],
    [
      'Review removed',
      'Review',
      { ReviewBook: reply('reviewBook') },
      { review: 'Fun' },
      async (user: User) => {
        await user.clear(reviewBox());
        await user.click(button('Save review'));
        await user.click(button('Remove it'));
      },
    ],
    [
      'Page saved',
      'Progress',
      { LogProgress: reply('logProgress', { currentPage: 12 }) },
      {},
      (user: User) => savePage(user, '12'),
    ],
    [
      'Moved to Want to read',
      'Move to',
      { AddToShelf: reply('addToShelf', { shelf: 'TO_READ' }) },
      {},
      (user: User) => user.click(button('Want to read')),
    ],
  ])('says “%s” in the %s panel', async (message, name, handlers, entry, change) => {
    const { user } = await open({ BookPage: bookPage(entry), ...handlers });
    await change(user);
    await waitFor(() => expect(said(name)).toBe(message));
  });

  it('confirms “Start reading” above the panels', async () => {
    const { user } = await open({
      BookPage: bookPage({ shelf: 'TO_READ' }),
      AddToShelf: reply('addToShelf', { shelf: 'CURRENTLY_READING' }),
    });
    await user.click(button('Start reading'));
    expect((await screen.findByText('Moved to Reading now')).closest('section')).toBeNull();
  });

  it('confirms a finish that opens no card', async () => {
    const { user } = await open({
      BookPage: bookPage(),
      FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2004-06-01' }),
    });
    await user.click(button('I finished it'));
    expect(await screen.findByText('Moved to Read')).toBeTruthy();
  });

  it('leaves the confirming of a finish to the card when it opens', async () => {
    const { user } = await open({
      BookPage: bookPage(),
      FinishBook: reply('finishBook', { shelf: 'READ', dateRead: TODAY }),
    });
    await user.click(button('I finished it'));
    await screen.findByRole('heading', { name: /you finished/i });
    expect(screen.queryByText(/Moved to/)).toBeNull();
  });

  it('says a read was added where the reader can see it, in its panel', async () => {
    const { user } = await open({
      BookPage: bookPage({ shelf: 'READ', dateRead: '2004-06-01' }),
      AddRead: reply('addRead', { shelf: 'READ', reads: [read('r-1', '2004-06-01'), read('r-2')] }),
    });
    await user.click(button('Add an earlier read'));
    await user.click(button('A while ago'));
    await waitFor(() => expect(panel('Read 2 times').getAllByText('Read 2 times')).toHaveLength(2));
  });

  it('empties the message as the same change is made again, so that it is announced again', async () => {
    const second = held();
    const { user } = await open({
      BookPage: bookPage({ rating: 4 }),
      RateBook: [reply('rateBook', { rating: 4 }), second.handler],
    });
    await user.click(button('4 stars'));
    await waitFor(() => expect(said('Rating')).toBe('Rating saved'));
    const announcer = panel('Rating').getByRole('status');
    await user.click(button('4 stars'));
    expect(announcer.textContent).toBe('');
    await act(async () => second.release(reply('rateBook', { rating: 4 })));
    await waitFor(() => expect(announcer.textContent).toBe('Rating saved'));
  });

  it('keeps the message until another change is started, however long that is', async () => {
    const { user } = await open({ BookPage: bookPage(), LogProgress: reply('logProgress', { currentPage: 12 }) });
    await savePage(user, '12');
    await waitFor(() => expect(said('Progress')).toBe('Page saved'));
    vi.useFakeTimers();
    act(() => void vi.advanceTimersByTime(600_000));
    expect(said('Progress')).toBe('Page saved');
    vi.useRealTimers();
  });

  it.each([
    [
      'Review',
      { ReviewBook: reply('reviewBook', { review: 'Fun' }) },
      (user: User) => saveReview(user, 'Fun'),
      reviewBox,
    ],
    [
      'Progress',
      { LogProgress: reply('logProgress', { currentPage: 12 }) },
      (user: User) => savePage(user, '12'),
      pageBox,
    ],
  ])('drops the message in the %s panel once the reader types there', async (name, handlers, change, box) => {
    const { user } = await open({ BookPage: bookPage(), ...handlers });
    await change(user);
    await waitFor(() => expect(said(name)).not.toBe(''));
    await user.type(box(), '1');
    expect(said(name)).toBe('');
  });

  it('drops the move’s message when another move is started', async () => {
    const { user } = await open({
      BookPage: bookPage(),
      AddToShelf: reply('addToShelf', { shelf: 'TO_READ' }),
    });
    await user.click(button('Want to read'));
    await waitFor(() => expect(said('Move to')).toBe('Moved to Want to read'));
    await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
    expect(said('Move to')).toBe('');
  });
});

describe('after a save that fails', () => {
  it.each([
    ['Rating', 'RateBook', (user: User) => user.click(button('4 stars'))],
    ['Review', 'ReviewBook', (user: User) => saveReview(user, 'Fun')],
    ['Progress', 'LogProgress', (user: User) => savePage(user, '12')],
    ['Finished?', 'FinishBook', (user: User) => user.click(button('I finished it'))],
    ['Move to', 'AddToShelf', (user: User) => user.click(button('Want to read'))],
  ])('says why in the %s panel, and nowhere else', async (name, operation, change) => {
    const { user } = await open({ BookPage: bookPage(), [operation]: failure });
    await change(user);
    expect((await panel(name).findByRole('alert')).textContent).toBe('Not that one');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  const kept = ['4 stars', 'Clear rating', 'Save page', 'Want to read', 'I finished it', 'Save date'];
  it.each(kept)('keeps focus on “%s”', async (name) => {
    const { user } = await open({
      BookPage: bookPage({ rating: 2, dateStarted: '2026-02-01' }),
      RateBook: failure,
      LogProgress: failure,
      AddToShelf: failure,
      FinishBook: failure,
      SetReadingDates: failure,
    });
    if (name === 'Save page') await user.type(pageBox(), '12');
    if (name === 'Save date') {
      await user.clear(dayBox('Start date'));
      await user.type(dayBox('Start date'), '2026-02-03');
    }
    await user.click(button(name));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(button(name));
  });

  it('keeps focus on the button of an earlier read’s dates', async () => {
    const { user } = await open({
      BookPage: bookPage({ shelf: 'READ', reads: [read('r-2', '2026-03-05'), read('r-1', '2025-02-14')] }),
      SetReadDates: failure,
    });
    await user.click(screen.getByRole('button', { name: 'Change dates of the read finished Mar 5, 2026' }));
    await user.clear(dayBox('Finish date'));
    await user.type(dayBox('Finish date'), '2026-03-06');
    await user.click(button('Save dates'));
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(button('Save dates'));
  });

  it('keeps a refused page’s message when the page before it is saved', async () => {
    const first = held();
    const { user } = await open({ BookPage: bookPage(), LogProgress: first.handler });
    await savePage(user, '33');
    await user.clear(pageBox());
    await user.type(pageBox(), '4x{Enter}');
    await act(async () => first.release(reply('logProgress', { currentPage: 33 })));
    await screen.findByText('Page 33 of 240 (13%)');
    expect(panel('Progress').getByRole('alert').textContent).toBe('The page must be a whole number');
    expect(said('Progress')).toBe('');
  });
});

describe('a rating that is cleared', () => {
  const clear = async (answer: unknown) => {
    const page = await open({ BookPage: bookPage({ rating: 2 }), RateBook: answer });
    await page.user.click(button('Clear rating'));
    return page;
  };

  it('leaves focus on the stars, as its button goes', async () => {
    await clear(reply('rateBook'));
    await waitFor(() => expect(document.activeElement).toBe(button('1 star')));
  });

  it('leaves focus with someone who has moved on while it saved', async () => {
    const save = held();
    await clear(save.handler);
    reviewBox().focus();
    await act(async () => save.release(reply('rateBook')));
    await waitFor(() => expect(said('Rating')).toBe('Rating cleared'));
    expect(document.activeElement).toBe(reviewBox());
  });
});

describe('a rating from the finished-book card', () => {
  const rate = async (answer: unknown) => {
    const { user } = await open({
      BookPage: bookPage(),
      FinishBook: reply('finishBook', { shelf: 'READ', dateRead: TODAY }),
      RateBook: answer,
    });
    await user.click(button('I finished it'));
    const card = within(await screen.findByRole('region', { name: /you finished/i }));
    await user.click(card.getByRole('button', { name: '4 stars' }));
    return card;
  };

  it('is confirmed in the card', async () => {
    const card = await rate(reply('rateBook', { shelf: 'READ', dateRead: TODAY, rating: 4 }));
    await waitFor(() => expect(card.getByRole('status').textContent).toBe('Rating saved'));
  });

  it('says in the card why it was refused', async () => {
    const card = await rate(failure);
    expect((await card.findByRole('alert')).textContent).toBe('Not that one');
  });
});

describe('leaving the page while a save waits its turn', () => {
  it('sends it before what is saved on coming back', async () => {
    const rating = held();
    const { api, user } = await open({
      BookPage: bookPage(),
      RateBook: rating.handler,
      ReviewBook: [reply('reviewBook', { review: 'OLDER' }), reply('reviewBook', { review: 'NEWER' })],
    });
    await user.click(button('4 stars'));
    await saveReview(user, 'OLDER');
    await act(() => router.navigate('/nowhere'));
    await act(() => router.navigate(PATH));
    await screen.findByRole('heading', { name: 'Dog Man' });
    await saveReview(user, 'NEWER');
    await act(async () => rating.release(reply('rateBook', { rating: 4 })));
    await waitFor(() => expect(names(api)).toEqual(['RateBook', 'ReviewBook', 'ReviewBook']));
    const reviews = api.variables.map((sent) => sent.review).filter(Boolean);
    expect(reviews).toEqual(['OLDER', 'NEWER']);
  });
});

describe('a move made from a button that goes with it', () => {
  it('leaves focus on “Move to”', async () => {
    const { user } = await open({ BookPage: bookPage(), AddToShelf: reply('addToShelf', { shelf: 'TO_READ' }) });
    await user.click(button('Want to read'));
    await screen.findByRole('button', { name: 'Start reading' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Move to' })));
  });
});

describe('a button pressed twice while it saves', () => {
  const pressed = ['4 stars', 'Clear rating', 'Save review', 'Save page', 'I finished it', 'Want to read'];
  it.each(pressed)('sends one request: “%s”', async (name) => {
    const save = held();
    const { api, user } = await open({
      BookPage: bookPage({ rating: 2 }),
      ReviewBook: save.handler,
      RateBook: save.handler,
      LogProgress: save.handler,
      FinishBook: save.handler,
      AddToShelf: save.handler,
    });
    const writes = ['ReviewBook', 'RateBook', 'LogProgress', 'FinishBook', 'AddToShelf'];
    const saves = () => names(api).filter((sent) => writes.includes(sent));
    if (name === 'Save page') await user.type(pageBox(), '12');
    if (name === 'Save review') await user.type(reviewBox(), 'Fun');
    await user.click(button(name));
    await user.click(button(name));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(document.activeElement).toBe(button(name));
    expect(button(name).hasAttribute('disabled')).toBe(false);
    // A second one would be waiting its turn behind the first.
    await act(async () => save.release(failure));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(saves()).toHaveLength(1);
  });
});

describe('saves in a row', () => {
  it('sends a rating pressed while a review is saved only once the review has answered', async () => {
    const review = held();
    const { api, user } = await open({
      BookPage: bookPage(),
      ReviewBook: review.handler,
      RateBook: reply('rateBook', { rating: 4, review: 'Fun' }),
    });
    await saveReview(user, 'Fun');
    await user.click(button('4 stars'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(names(api)).toEqual(['ReviewBook']);
    await act(async () => review.release(reply('reviewBook', { review: 'Fun' })));
    await waitFor(() => expect(said('Rating')).toBe('Rating saved'));
    expect(names(api)).toEqual(['ReviewBook', 'RateBook']);
    expect(said('Review')).toBe('Review saved');
  });

  it('leaves the later rating on screen when the earlier answer is late', async () => {
    const first = held();
    const { api, user } = await open({
      BookPage: bookPage(),
      RateBook: [first.handler, reply('rateBook', { rating: 5 })],
    });
    await user.click(button('4 stars'));
    await user.click(button('5 stars'));
    await act(async () => first.release(reply('rateBook', { rating: 4 })));
    await waitFor(() => expect(button('5 stars').getAttribute('aria-pressed')).toBe('true'));
    expect(names(api)).toEqual(['RateBook', 'RateBook']);
  });

  it('reports only the last rating pressed', async () => {
    const first = held();
    const second = held();
    const { user } = await open({ BookPage: bookPage(), RateBook: [first.handler, second.handler] });
    await user.click(button('4 stars'));
    await user.click(button('5 stars'));
    await act(async () => first.release(failure));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(said('Rating')).toBe('');
    await act(async () => second.release(reply('rateBook', { rating: 5 })));
    await waitFor(() => expect(said('Rating')).toBe('Rating saved'));
  });

  it('sends the next one after one that never got an answer', async () => {
    const { api, user } = await open({
      BookPage: bookPage(),
      ReviewBook: unreachable,
      RateBook: reply('rateBook', { rating: 4 }),
    });
    await saveReview(user, 'Fun');
    await user.click(button('4 stars'));
    await waitFor(() => expect(said('Rating')).toBe('Rating saved'));
    expect(names(api)).toEqual(['ReviewBook', 'RateBook']);
  });

  it('offers to put the old review back while a new one is being saved', async () => {
    const first = held();
    const { api, user } = await open({
      BookPage: bookPage({ review: 'Old' }),
      ReviewBook: [first.handler, reply('reviewBook', { review: 'Old' })],
    });
    await saveReview(user, 'New');
    await saveReview(user, 'Old');
    await act(async () => first.release(reply('reviewBook', { review: 'New' })));
    await waitFor(() => expect(names(api)).toHaveLength(2));
    await waitFor(() => expect(said('Review')).toBe('Review saved'));
    expect(reviewBox().value).toBe('Old');
  });

  it('keeps a page typed while the last one is being saved', async () => {
    const first = held();
    const { user } = await open({ BookPage: bookPage(), LogProgress: first.handler });
    await savePage(user, '12');
    await user.clear(pageBox());
    await user.type(pageBox(), '20');
    await act(async () => first.release(reply('logProgress', { currentPage: 12 })));
    await screen.findByText('Page 12 of 240 (5%)');
    expect(pageBox().value).toBe('20');
  });
});

describe('the review box', () => {
  const described = () => {
    const id = reviewBox().getAttribute('aria-describedby');
    return id ? document.getElementById(id) : null;
  };

  it.each([
    [4500, undefined],
    [4501, '499 characters left'],
    [4999, '1 character left'],
  ])('with %i characters says “%s”', async (length, message) => {
    await open({ BookPage: bookPage({ review: 'a'.repeat(length) }) });
    expect(described()?.textContent).toBe(message);
  });

  it('does not have the count read out as it changes', async () => {
    await open({ BookPage: bookPage({ review: 'a'.repeat(4600) }) });
    expect(described()!.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  });
});
