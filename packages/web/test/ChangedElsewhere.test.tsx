import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { BookPageDocument } from '../src/queries.generated.ts';
import { routes } from '../src/routes.tsx';
import type { ShelfName } from '../src/shelfMoves.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads, nextBooks, TODAY } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

const read = (id: string, dateRead: string | null = null) => ({ __typename: 'Read', id, dateStarted: null, dateRead });
type Read = ReturnType<typeof read>;

const entryFields = (shelf: ShelfName, reads: Read[], id = 'e-1') => ({
  __typename: 'ShelfEntry',
  id,
  shelf,
  rating: null,
  review: null,
  dateStarted: null,
  dateRead: reads.find((one) => one.dateRead)?.dateRead ?? null,
  readCount: reads.length,
  currentPage: null,
  currentPercent: null,
  reads,
});

const onShelf = (shelf: ShelfName, reads: Read[], id = 'e-1', bookId = 'b-1', title = 'Dog Man') => ({
  ...entryFields(shelf, reads, id),
  book: {
    __typename: 'Book',
    id: bookId,
    sourceId: 's-1',
    title,
    subtitle: null,
    authors: ['Dav Pilkey'],
    pages: 240,
    releaseYear: 2016,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
    description: null,
  },
});

const profile = (entry: ReturnType<typeof onShelf>) => ({ __typename: 'Profile', id: 'p-2', name: 'Sam', entry });
const bookPage = (shelf: ShelfName, reads: Read[]) => ({ data: { profile: profile(onShelf(shelf, reads)) } });

const refusal = (message: string) => ({ errors: [{ message, extensions: { code: 'CONFLICT' } }] });
const MOVE_REFUSED = 'This book was finished or changed since you opened it, so it was not moved';

const once = [read('r-1', '2025-02-14')];
const twice = [read('r-2', '2026-03-05'), ...once];

const renderAt = (handlers: Parameters<typeof fakeApi>[0], path = '/p/p-2/book/b-1') => {
  const api = fakeApi({ ...finishReads, ...noProgress, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  const show = () =>
    render(
      <ApolloProvider client={client}>
        <ParentSessionProvider session={createParentSession()}>
          <RouterProvider router={router} />
        </ParentSessionProvider>
      </ApolloProvider>,
    );
  return { api, client, show, user: userEvent.setup() };
};

const open = async (handlers: Parameters<typeof fakeApi>[0]) => {
  const page = renderAt(handlers);
  page.show();
  await screen.findByRole('heading', { name: 'Dog Man' });
  return page;
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const summary = () => screen.getByText(/On Sam’s shelf:/).textContent;
const sent = (api: ReturnType<typeof fakeApi>, operation: string) =>
  api.calls.flatMap((call, index) => (call.operationName === operation ? [api.variables[index]] : []));
const moveRegion = () => within(screen.getByRole('region', { name: 'Move to' }));
const messages = () => screen.getAllByRole('alert').map((alert) => alert.textContent);

describe('a book finished since the page was drawn', () => {
  it('is not moved from a saved copy that says “Reading now”, which then shows it as Read', async () => {
    let answer: (value: unknown) => void = () => {};
    const { api, client, show, user } = renderAt({
      BookPage: [() => new Promise((resolve) => (answer = resolve)), bookPage('READ', once)],
      AddToShelf: refusal(MOVE_REFUSED),
    });
    const saved = profile(onShelf('CURRENTLY_READING', []));
    client.writeQuery({ query: BookPageDocument, variables: { id: 'p-2', bookId: 'b-1' }, data: { profile: saved } });
    show();

    await user.click(await screen.findByRole('button', { name: 'Want to read' }));
    answer(bookPage('CURRENTLY_READING', []));

    await waitFor(() => expect(summary()).toBe('On Sam’s shelf: Read · Finished Feb 14, 2025'));
    expect(sent(api, 'AddToShelf')).toMatchObject([{ shelf: 'TO_READ', seenRead: null }]);
    expect(moveRegion().getByRole('alert').textContent).toBe(MOVE_REFUSED);
    expect(document.activeElement).toBe(button('Want to read'));
  });

  it('keeps “Start reading”’s message and focus on the button that takes its place', async () => {
    const { user } = await open({
      BookPage: [bookPage('TO_READ', []), bookPage('READ', once)],
      AddToShelf: refusal(MOVE_REFUSED),
    });
    const start = button('Start reading');

    await user.click(start);

    await waitFor(() => expect(messages()).toEqual([MOVE_REFUSED]));
    expect(button('Read it again')).toBe(start);
    expect(document.activeElement).toBe(start);
  });
});

describe('a confirmed move off Read that is refused', () => {
  it('loads the book again and keeps the message in the panel', async () => {
    const changed = [read('r-1', '2024-01-01')];
    const { api, user } = await open({
      BookPage: [bookPage('READ', once), bookPage('READ', changed)],
      AddToShelf: refusal(MOVE_REFUSED),
    });

    await user.click(button('Want to read'));
    await user.click(button('Move it'));

    await waitFor(() => expect(moveRegion().getByRole('alert').textContent).toBe(MOVE_REFUSED));
    expect(summary()).toBe('On Sam’s shelf: Read · Finished Jan 1, 2024');
    expect(sent(api, 'BookPage')).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Move to' }));
  });
});

describe('a removal of a read that is refused', () => {
  const REFUSED = 'This read has changed since you opened the page, so it was not removed';
  const remove = 'Remove the read finished Mar 5, 2026';

  it('asks again about the read as it now is, with the message and focus kept', async () => {
    const changed = [read('r-2', '2026-04-01'), ...once];
    const { api, user } = await open({
      BookPage: [bookPage('READ', twice), bookPage('READ', changed)],
      RemoveRead: refusal(REFUSED),
    });

    await user.click(button(remove));
    await user.click(button('Remove it'));

    await screen.findByText('Remove the read finished Apr 1, 2026?');
    await waitFor(() => expect(messages()).toEqual([REFUSED]));
    expect(screen.getByRole('alert').closest('li')!.textContent).toContain('Finished Apr 1, 2026');
    expect(document.activeElement).toBe(button('Remove it'));
    expect(sent(api, 'RemoveRead')).toEqual([
      { readId: 'r-2', seenDates: { dateStarted: null, dateRead: '2026-03-05' } },
    ]);
  });

  it('keeps the message and focus by “Add an earlier read” once only one read is left', async () => {
    const { user } = await open({
      BookPage: [bookPage('READ', twice), bookPage('READ', [twice[0]!])],
      RemoveRead: refusal(REFUSED),
    });

    await user.click(button(remove));
    await user.click(button('Remove it'));

    await waitFor(() => expect(messages()).toEqual([REFUSED]));
    expect(within(screen.getByRole('region', { name: 'Earlier reads' })).getByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(button('Add an earlier read'));
  });
});

describe('“Start reading” on a next book that is refused', () => {
  it('loads the page again and keeps the message and focus in its row', async () => {
    const next = onShelf('TO_READ', [], 'e-2', 'b-2', 'Cat Kid');
    const finished = [read('r-1', TODAY)];
    const { api, user } = await open({
      BookPage: [bookPage('CURRENTLY_READING', []), bookPage('READ', finished)],
      NextBooks: nextBooks(next),
      FinishBook: { data: { finishBook: entryFields('READ', finished) } },
      AddToShelf: refusal(MOVE_REFUSED),
    });
    await user.click(button('I finished it'));
    const start = await screen.findByRole('button', { name: 'Start reading Cat Kid' });
    const loads = sent(api, 'BookPage').length;

    await user.click(start);

    await waitFor(() => expect(messages()).toEqual([MOVE_REFUSED]));
    expect(sent(api, 'BookPage')).toHaveLength(loads + 1);
    expect(sent(api, 'AddToShelf')).toMatchObject([{ bookId: 'b-2', seenRead: null }]);
    expect(document.activeElement).toBe(start);
  });
});

describe('the search page after a refusal', () => {
  const hit = {
    __typename: 'Book',
    sourceId: 's-1',
    title: 'Dog Man',
    authors: ['Dav Pilkey'],
    pages: null,
    releaseYear: null,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
  };
  const shelved = (shelf: ShelfName, reads: Read[]) => ({
    ...entryFields(shelf, reads),
    book: { __typename: 'Book', id: 'b-1', sourceId: 's-1' },
  });
  const searchShelf = (...entries: ReturnType<typeof shelved>[]) => ({
    data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf: entries } },
  });

  const search = async (handlers: Parameters<typeof fakeApi>[0]) => {
    const page = renderAt(
      {
        SearchBooks: { data: { searchBooks: [hit] } },
        ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
        ...handlers,
      },
      '/p/p-2/search',
    );
    page.show();
    await page.user.type(screen.getByLabelText(/title, author or isbn/i), 'dog');
    await page.user.click(button('Search'));
    await screen.findByText('Dog Man');
    return page;
  };
  const row = () => screen.getByText('Dog Man').closest('li')!;

  it('shows where the book now is, with the message and focus on the book', async () => {
    const { api, user } = await search({
      SearchShelf: [searchShelf(shelved('CURRENTLY_READING', [])), searchShelf(shelved('READ', once))],
      AddToShelf: refusal(MOVE_REFUSED),
    });

    await user.click(button('Want to read'));
    await user.click(button('Move it'));

    await waitFor(() => expect(row().textContent).toContain('On Sam’s shelf: Read'));
    expect(within(row()).getByRole('alert').textContent).toBe(MOVE_REFUSED);
    expect(row().contains(document.activeElement)).toBe(true);
    expect(sent(api, 'AddToShelf')).toMatchObject([{ seenRead: null }]);
  });

  it('forgets what it had added itself, so the next press sends what is shown', async () => {
    const added = {
      ...entryFields('CURRENTLY_READING', []),
      dateAdded: '2026-12-15',
      book: { ...hit, id: 'b-1', subtitle: null, description: null },
    };
    const reading = { data: { addToShelf: added } };
    const { api, user } = await search({
      SearchShelf: [searchShelf(), searchShelf(shelved('READ', once))],
      AddToShelf: [reading, refusal(MOVE_REFUSED)],
    });
    await user.click(button('Reading now'));
    await screen.findByText('Added to Reading now');

    await user.click(button('Want to read'));
    await user.click(button('Move it'));
    await waitFor(() => expect(row().textContent).toContain('On Sam’s shelf: Read'));
    await user.click(button('Want to read'));
    await user.click(button('Move it'));

    await waitFor(() => expect(sent(api, 'AddToShelf')).toHaveLength(3));
    expect(sent(api, 'AddToShelf')[2]).toMatchObject({
      seenRead: { id: 'r-1', dateStarted: null, dateRead: '2025-02-14' },
    });
  });
});
