import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishDay, finishGoal, finishReads, TODAY } from './finishReads.ts';

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...handlers });
  const session = createParentSession();
  const client = createApolloClient({ getAccessToken: async () => 'tok', getParentToken: session.getToken, fetch: api.fetch });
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
  dateRead: TODAY,
  currentPage: null,
  ...over,
});

const onShelf = (id: string, title: string, over: Record<string, unknown>) => ({
  ...saved(over),
  id: `e-${id}`,
  book: {
    __typename: 'Book',
    id: `b-${id}`,
    title,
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

const bookPage = (entry: Record<string, unknown> = {}, others: unknown[] = []) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      shelf: [onShelf('1', 'Dog Man', { shelf: 'CURRENTLY_READING', dateRead: null, ...entry }), ...others],
    },
  },
});

const PATH = '/p/p-2/book/b-1';
const finishing = (over: Record<string, unknown> = {}) => ({ data: { finishBook: saved(over) } });
const moving = (over: Record<string, unknown> = {}) => ({ data: { addToShelf: saved(over) } });
const refused = { errors: [{ message: 'Not that day', extensions: { code: 'BAD_USER_INPUT' } }] };

const heading = () => screen.findByRole('heading', { name: /^You finished Dog Man ?!$/ });
const noCard = () => expect(screen.queryByRole('heading', { name: /you finished/i })).toBeNull();
const card = async () => within((await heading()).closest('section')!);

const finishIt = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: 'I finished it' }));
const panel = (name: string) => within(screen.getByRole('region', { name }));
const moveToRead = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole('region', { name: 'Move to' });
  await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
};

const finished = async (handlers: Parameters<typeof fakeApi>[0] = {}, entry: { rating?: number; shelf?: string } = {}, others: unknown[] = []) => {
  const page = renderAt(PATH, { BookPage: bookPage(entry, others), FinishBook: finishing({ rating: entry.rating ?? null }), ...handlers });
  await finishIt(page.user);
  await heading();
  return page;
};

const settled = async (api: ReturnType<typeof fakeApi>, operationName: string) => {
  await waitFor(() => expect(api.calls.map((call) => call.operationName)).toContain(operationName));
  await waitFor(() => {
    const buttons = panel('Move to').getAllByRole('button') as HTMLButtonElement[];
    expect(buttons.every((button) => !button.disabled)).toBe(true);
  });
};

describe('the card for a finished book', () => {
  describe('appears', () => {
    it('after “I finished it” from Reading now, in place of the Finish panel', async () => {
      await finished();
      expect(screen.queryByRole('region', { name: 'Finished?' })).toBeNull();
    });

    it('after “I finished it” on a book on Want to read', async () => {
      await finished({}, { shelf: 'TO_READ' });
    });

    it('after “I finished it” with today picked', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage(), FinishBook: finishing() });
      await user.type(await screen.findByLabelText('Date finished (optional)'), TODAY);
      await finishIt(user);
      await heading();
    });

    it('after “Move to: Read” on a book being read', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage(), AddToShelf: moving() });
      await moveToRead(user);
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
      await user.type(await screen.findByLabelText('Date finished (optional)'), '2026-12-14');
      await finishIt(user);
      await settled(api, 'FinishBook');
      noCard();
    });

    it('for “A while ago”', async () => {
      const { api, user } = renderAt(PATH, { BookPage: bookPage({ shelf: 'TO_READ' }), AddToShelf: moving({ dateRead: null }) });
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
      await settled(api, 'AddToShelf');
      noCard();
    });

    it('after a change in the “Finish date” panel', async () => {
      const { api, user } = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ' }),
        SetDateRead: { data: { setDateRead: saved() } },
      });
      await user.type(await screen.findByLabelText('Date finished'), TODAY);
      await user.click(screen.getByRole('button', { name: 'Save date' }));
      await settled(api, 'SetDateRead');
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
      await user.click(panel('Move to').getByRole('button', { name: 'Want to read' }));
      await waitFor(noCard);
      await waitFor(() => expect((panel('Move to').getByRole('button', { name: 'Read' }) as HTMLButtonElement).disabled).toBe(false));
      await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
      await screen.findByRole('region', { name: 'Finish date' });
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
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Date finished (optional)')));
    });

    it('keeps focus in the “Move to” panel for a direct move', async () => {
      const { user } = renderAt(PATH, { BookPage: bookPage(), AddToShelf: refused });
      await moveToRead(user);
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
      expect(await screen.findByText('2026 goal: up from 3 to 4 of 10 books')).toBeTruthy();
      expect(screen.queryByText('You reached your goal!')).toBeNull();
    });

    it('says when this book reached it', async () => {
      await finished({ FinishGoal: [finishGoal(9), finishGoal(10)] });
      expect(await screen.findByText('You reached your goal!')).toBeTruthy();
    });

    it('does not say so for a goal already passed', async () => {
      await finished({ FinishGoal: [finishGoal(10), finishGoal(11)] });
      await screen.findByText('2026 goal: up from 10 to 11 of 10 books');
      expect(screen.queryByText('You reached your goal!')).toBeNull();
    });

    it('is left out for a reader with no goal', async () => {
      await finished();
      expect((await card()).queryByText(/goal/i)).toBeNull();
    });

    it('is left out when the book does not count toward it', async () => {
      const { api } = await finished({ FinishGoal: finishGoal(3) });
      await waitFor(() => expect(api.calls.filter((call) => call.operationName === 'FinishGoal')).toHaveLength(2));
      expect((await card()).queryByText(/goal/i)).toBeNull();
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

  describe('stars', () => {
    const rated = { data: { rateBook: saved({ rating: 4 }) } };

    it('saves a rating and shows it in the card and the Rating panel', async () => {
      const { user } = await finished({ RateBook: rated });
      const stars = await card();
      await user.click(stars.getByRole('button', { name: '4 stars' }));
      await waitFor(() => expect(stars.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'));
      expect(panel('Rating').getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(stars.getByRole('button', { name: '4 stars' }));
    });

    it('says in the card why a rating was refused', async () => {
      const { user } = await finished({ RateBook: refused });
      const stars = await card();
      await user.click(stars.getByRole('button', { name: '4 stars' }));
      expect((await stars.findByRole('alert')).textContent).toContain('Not that day');
    });

    it('are not offered for a book that already has a rating', async () => {
      await finished({}, { rating: 3 });
      expect((await card()).queryByRole('button', { name: '4 stars' })).toBeNull();
    });
  });

  describe('next book', () => {
    const four = [waiting('2', 'Second'), waiting('3', 'Third'), waiting('4', 'Fourth'), waiting('5', 'Fifth')];
    const started = { data: { addToShelf: saved({ id: 'e-2', shelf: 'CURRENTLY_READING', dateRead: null }) } };

    it('offers the first three from Want to read, in the shelf’s order', async () => {
      await finished({}, {}, four);
      const buttons = (await card()).getAllByRole('button', { name: /start reading/i });
      expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
        'Start reading Second',
        'Start reading Third',
        'Start reading Fourth',
      ]);
    });

    it('starts one, keeps its row and moves focus to its link', async () => {
      const { api, user } = await finished({ AddToShelf: started }, {}, four);
      await user.click((await card()).getByRole('button', { name: 'Start reading Second' }));
      const link = await screen.findByRole('link', { name: 'Open Second' });
      expect(link.getAttribute('href')).toBe('/p/p-2/book/b-2');
      expect(document.activeElement).toBe(link);
      const sent = api.variables[api.calls.findIndex((call) => call.operationName === 'AddToShelf')];
      expect(sent).toEqual({ profileId: 'p-2', bookId: 'b-2', shelf: 'CURRENTLY_READING' });
    });

    it('leaves focus on a star pressed after a book was started', async () => {
      const { user } = await finished({ AddToShelf: started, RateBook: { data: { rateBook: saved({ rating: 4 }) } } }, {}, four);
      const shown = await card();
      await user.click(shown.getByRole('button', { name: 'Start reading Second' }));
      await screen.findByRole('link', { name: 'Open Second' });
      await user.click(shown.getByRole('button', { name: '4 stars' }));
      await waitFor(() => expect(shown.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'));
      expect(document.activeElement).toBe(shown.getByRole('button', { name: '4 stars' }));
    });

    it('says beside the book why starting it was refused', async () => {
      const { user } = await finished({ AddToShelf: refused }, {}, four);
      const row = (await card()).getByRole('button', { name: 'Start reading Second' }).closest('li')!;
      await user.click(within(row).getByRole('button'));
      expect((await within(row).findByRole('alert')).textContent).toContain('Not that day');
    });

    it('does not carry the card to the next book’s page', async () => {
      const { user } = await finished({ AddToShelf: started }, {}, four);
      await user.click((await card()).getByRole('button', { name: 'Start reading Second' }));
      await user.click(await screen.findByRole('link', { name: 'Open Second' }));
      await screen.findByRole('heading', { name: 'Second' });
      noCard();
    });

    it('offers “Find a book” when nothing is waiting', async () => {
      await finished();
      expect((await card()).getByRole('link', { name: 'Find a book' }).getAttribute('href')).toBe('/p/p-2/search');
    });
  });

  describe('from search and manual add', () => {
    const fromSearch = async () => {
      const page = renderAt('/p/p-2/search', {
        SearchShelf: { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf: [] } } },
        SearchBooks: {
          data: {
            searchBooks: [
              { __typename: 'Book', sourceId: 's-1', title: 'Dog Man', authors: ['Ann Lee'], pages: null, releaseYear: null, coverUrl: null, seriesName: null, seriesPosition: null },
            ],
          },
        },
        ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
        AddToShelf: moving(),
      });
      await page.user.type(screen.getByLabelText(/title, author or isbn/i), 'dog');
      await page.user.click(screen.getByRole('button', { name: 'Search' }));
      await page.user.click(await screen.findByRole('button', { name: 'Already read' }));
      await page.user.click(screen.getByRole('button', { name: 'Just now' }));
      await heading();
      return page;
    };

    const fromManualAdd = async () => {
      const page = renderAt('/p/p-2/add', {
        AddManualBook: { data: { addManualBook: { __typename: 'Book', id: 'b-1' } } },
        AddToShelf: moving(),
      });
      await page.user.type(screen.getByLabelText('Title'), 'Dog Man');
      await page.user.type(screen.getByLabelText(/^authors/i), 'Ann Lee');
      await page.user.selectOptions(screen.getByLabelText('Shelf'), 'Already read');
      await page.user.click(screen.getByRole('button', { name: 'Add book' }));
      await page.user.click(screen.getByRole('button', { name: 'Just now' }));
      await heading();
      return page;
    };

    it.each([
      ['search', fromSearch],
      ['manual add', fromManualAdd],
    ])('replaces the “Added to” message on %s, with no next book', async (_name, open) => {
      await open();
      const shown = await card();
      expect(screen.queryByText('Added to Read')).toBeNull();
      expect(screen.queryByText(/^Added “/)).toBeNull();
      expect(shown.queryByRole('link', { name: 'Find a book' })).toBeNull();
      expect(shown.getByRole('button', { name: '1 star' })).toBeTruthy();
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
