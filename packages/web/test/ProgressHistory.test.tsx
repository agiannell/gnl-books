import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { dayBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';

const open = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...handlers });
  const session = createParentSession();
  const client = createApolloClient({ getAccessToken: async () => 'tok', getParentToken: session.getToken, fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/p/p-2/book/b-1'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { api, user: userEvent.setup() };
};

const entryFields = (over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'CURRENTLY_READING',
  rating: null,
  review: null,
  dateStarted: '2026-03-01',
  dateRead: null,
  readCount: 0,
  currentPage: 50,
  currentPercent: null,
  reads: [],
  ...over,
});

const bookPage = (over: Record<string, unknown> = {}) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      shelf: [
        {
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
      ],
    },
  },
});

const progress = (...days: [day: string, page: number][]) => ({
  data: { readingProgress: days.map(([day, page]) => ({ __typename: 'ProgressDay', day, page })) },
});
const failure = { errors: [{ message: 'No progress today', extensions: { code: 'BAD_USER_INPUT' } }] };

const list = () => screen.findByRole('list', { name: 'Your progress so far' });
const lines = async () => within(await list()).getAllByRole('listitem').map((line) => line.textContent);
const asked = (api: ReturnType<typeof fakeApi>) =>
  api.calls.flatMap((call, index) => (call.operationName === 'ReadingProgress' ? [api.variables[index]] : []));
const savePage = async (user: ReturnType<typeof userEvent.setup>, page: string) => {
  await user.type(screen.getByLabelText(/i’m on page/i), page);
  await user.click(screen.getByRole('button', { name: 'Save page' }));
};

describe('the progress history on the book page', () => {
  it('lists each day with its page, in the order given, for the open entry', async () => {
    const { api } = open({ BookPage: bookPage(), ReadingProgress: progress(['2026-03-09', 50], ['2026-03-02', 12]) });

    expect(await lines()).toEqual(['Mar 9, 2026Page 50', 'Mar 2, 2026Page 12']);
    expect(asked(api)).toEqual([{ shelfEntryId: 'e-1' }]);
  });

  it('says nothing when no day has an entry', async () => {
    const { api } = open({ BookPage: bookPage(), ReadingProgress: progress() });

    await screen.findByLabelText(/i’m on page/i);
    await waitFor(() => expect(asked(api)).toHaveLength(1));
    expect(screen.queryByText('Your progress so far')).toBeNull();
  });

  it('is not asked for on a book that is not being read', async () => {
    const { api } = open({ BookPage: bookPage({ shelf: 'TO_READ' }) });

    await screen.findByRole('heading', { name: 'Dog Man' });
    expect(asked(api)).toEqual([]);
  });

  it('leaves the rest of the page usable while it loads', async () => {
    open({ BookPage: bookPage(), ReadingProgress: () => new Promise(() => {}) });

    expect(await screen.findByLabelText(/i’m on page/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: '5 stars' })).toBeTruthy();
  });

  it('says when it cannot be loaded, and loads on another try', async () => {
    const { user } = open({ BookPage: bookPage(), ReadingProgress: [failure, progress(['2026-03-09', 50])] });

    expect((await screen.findByRole('alert')).textContent).toContain('No progress today');
    expect(screen.getByRole('button', { name: 'Save page' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await lines()).toEqual(['Mar 9, 2026Page 50']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // The page stays the same, so nothing about the entry says that there is a new day.
  it('shows a new save, also of the page the reader was already on', async () => {
    const { user } = open({
      BookPage: bookPage(),
      ReadingProgress: [progress(['2026-03-02', 50]), progress(['2026-03-09', 50], ['2026-03-02', 50])],
      LogProgress: { data: { logProgress: entryFields() } },
    });
    await list();

    await savePage(user, '50');

    await waitFor(async () => expect(await lines()).toEqual(['Mar 9, 2026Page 50', 'Mar 2, 2026Page 50']));
  });

  it('keeps the list on screen while it reads it again', async () => {
    const { api, user } = open({
      BookPage: bookPage(),
      ReadingProgress: [progress(['2026-03-02', 50]), () => new Promise(() => {})],
      LogProgress: { data: { logProgress: entryFields({ currentPage: 60 }) } },
    });
    await list();

    await savePage(user, '60');
    await waitFor(() => expect(asked(api)).toHaveLength(2));
    await act(async () => {});

    expect(await lines()).toEqual(['Mar 2, 2026Page 50']);
  });

  it('is read again after a new start date', async () => {
    const { user } = open({
      BookPage: bookPage(),
      ReadingProgress: [progress(['2026-03-09', 50], ['2026-03-02', 12]), progress(['2026-03-09', 50])],
      SetReadingDates: { data: { setReadingDates: entryFields({ dateStarted: '2026-03-05' }) } },
    });
    await list();

    const started = dayBox('Start date');
    await user.clear(started);
    await user.type(started, '2026-03-05');
    await user.click(screen.getByRole('button', { name: 'Save date' }));

    await waitFor(async () => expect(await lines()).toEqual(['Mar 9, 2026Page 50']));
  });

  it('shows nothing from before when the book comes back to Reading now', async () => {
    const moved = (shelf: string) => ({
      data: { addToShelf: { ...bookPage({ shelf }).data.profile.shelf[0], dateAdded: '2026-02-01' } },
    });
    const { api, user } = open({
      BookPage: bookPage(),
      ReadingProgress: [progress(['2026-03-02', 50]), () => new Promise(() => {})],
      AddToShelf: [moved('TO_READ'), moved('CURRENTLY_READING')],
    });
    await list();

    await user.click(screen.getByRole('button', { name: 'Want to read' }));
    await user.click(await screen.findByRole('button', { name: 'Start reading' }));
    await waitFor(() => expect(asked(api)).toHaveLength(2));

    expect(screen.getByLabelText(/i’m on page/i)).toBeTruthy();
    expect(screen.queryByText('Your progress so far')).toBeNull();
  });
});
