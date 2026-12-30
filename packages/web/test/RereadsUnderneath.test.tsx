import { gql } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { BookPageDocument } from '../src/queries.generated.ts';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';

const read = (id: string, dateRead: string | null = null) => ({ __typename: 'Read', id, dateStarted: null, dateRead });
type Read = ReturnType<typeof read>;

const entryFields = (reads: Read[]) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'READ' as const,
  rating: null,
  review: null,
  dateStarted: null,
  dateRead: reads.find((one) => one.dateRead)?.dateRead ?? null,
  readCount: reads.length,
  currentPage: null,
  currentPercent: null,
  reads,
});

const profile = (reads: Read[]) => ({
  __typename: 'Profile',
  id: 'p-2',
  name: 'Sam',
  entry: {
    ...entryFields(reads),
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
});
const bookPage = (reads: Read[]) => ({ data: { profile: profile(reads) } });
const reply = (name: string, reads: Read[]) => ({ data: { [name]: entryFields(reads) } });

const once = [read('r-1', '2025-02-14')];
const twice = [read('r-2', '2026-03-05'), ...once];

const renderAt = (handlers: Parameters<typeof fakeApi>[0], saved?: Read[], path = '/p/p-2/book/b-1') => {
  const api = fakeApi({ ...finishReads, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  if (saved)
    client.writeQuery({
      query: BookPageDocument,
      variables: { id: 'p-2', bookId: 'b-1' },
      data: { profile: profile(saved) },
    });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { api, client, user: userEvent.setup() };
};

const changedElsewhere = (client: ReturnType<typeof renderAt>['client'], reads: Read[]) =>
  act(async () =>
    client.writeQuery({
      query: BookPageDocument,
      variables: { id: 'p-2', bookId: 'b-1' },
      data: { profile: profile(reads) },
    }),
  );

const held = () => {
  let release: (value: unknown) => void = () => {};
  const answer = new Promise((resolve) => (release = resolve));
  return { handler: () => answer, release: (value: unknown) => act(async () => release(value)) };
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const noButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const open = () => screen.findByRole('heading', { name: 'Dog Man' });
const sent = (api: ReturnType<typeof fakeApi>, operation: string) =>
  api.calls.filter((call) => call.operationName === operation);
const moveGroup = () => screen.getByRole('group', { name: 'Move to' });
const question = (name: RegExp) => screen.getByRole('group', { name });

describe('a question about a book whose reads then change', () => {
  it('is closed when the reader adds an earlier read, so the latest is not removed', async () => {
    const { api, user } = renderAt({ BookPage: bookPage(once), AddRead: reply('addRead', [...once, read('r-0')]) });
    await open();
    await user.click(button('Want to read'));

    await user.click(button('Add an earlier read'));
    await user.click(button('A while ago'));
    await screen.findByRole('region', { name: 'Read 2 times' });

    expect(noButton('Move it')).toBeNull();
    expect(sent(api, 'AddToShelf')).toEqual([]);
  });

  it('is closed when a change arrives from elsewhere, with focus on “Move to”', async () => {
    const { api, client, user } = renderAt({ BookPage: bookPage(once) });
    await open();
    await user.click(button('Want to read'));
    expect(document.activeElement).toBe(question(/^Move it from/));

    await changedElsewhere(client, twice);

    expect(noButton('Move it')).toBeNull();
    expect(document.activeElement).toBe(moveGroup());
    expect(sent(api, 'AddToShelf')).toEqual([]);
  });

  it('closes the notice that the book stays on Read', async () => {
    const { client, user } = renderAt({ BookPage: bookPage(twice) });
    await open();
    await user.click(button('Want to read'));

    await changedElsewhere(client, [...twice, read('r-0')]);

    expect(screen.queryByText(/so it stays on Read/)).toBeNull();
    expect(document.activeElement).toBe(moveGroup());
  });

  it('leaves focus in the list of reads when a removal there closes the notice', async () => {
    const thrice = [...twice, read('r-0')];
    const { user } = renderAt({ BookPage: bookPage(thrice), RemoveRead: reply('removeRead', twice) });
    await open();
    await user.click(button('Want to read'));

    await user.click(button('Remove one'));
    await user.click(button('Remove it'));

    await waitFor(() => expect(noButton('Remove one')).toBeNull());
    expect(screen.queryByText(/so it stays on Read/)).toBeNull();
    expect(document.activeElement).toBe(button('Add an earlier read'));
  });

  it.each([
    ['a dated read', 'Remove the read finished Mar 5, 2026', twice, [read('r-2', '2024-01-01'), ...once]],
    // The first read with no date is now another one.
    [
      'the reads with no date',
      'Remove one',
      [...once, read('r-0'), read('r-00')],
      [...once, read('r-0', '2022-05-05'), read('r-00')],
    ],
  ])('closes the removal question for %s', async (_name, name, before, after) => {
    const { api, client, user } = renderAt({ BookPage: bookPage(before) });
    await open();
    await user.click(button(name));
    expect(document.activeElement).toBe(question(/^Remove .*\?$/));

    await changedElsewhere(client, after);

    expect(noButton('Remove it')).toBeNull();
    expect(document.activeElement).toBe(button('Add an earlier read'));
    expect(sent(api, 'RemoveRead')).toEqual([]);
  });

  it('is closed on the search page too', async () => {
    const hit = (sourceId: string, title: string) => ({
      __typename: 'Book',
      sourceId,
      title,
      authors: ['Ann Lee'],
      pages: null,
      releaseYear: null,
      coverUrl: null,
      seriesName: null,
      seriesPosition: null,
    });
    const shelf = (readCount: number) => ({
      data: {
        profile: {
          __typename: 'Profile',
          id: 'p-2',
          name: 'Sam',
          shelf: [
            {
              __typename: 'ShelfEntry',
              id: 'e-1',
              shelf: 'READ',
              dateRead: '2026-03-05',
              readCount,
              reads: [],
              book: { __typename: 'Book', id: 'b-1', sourceId: 's-1' },
            },
          ],
        },
      },
    });
    // A failed add reloads the shelf, which is how it can change under an open question.
    const { api, user } = renderAt(
      {
        SearchShelf: [shelf(1), shelf(2)],
        SearchBooks: { data: { searchBooks: [hit('s-1', 'Dog Man'), hit('s-2', 'Cat Kid')] } },
        ImportBook: { errors: [{ message: 'Not now', extensions: { code: 'NOT_FOUND' } }] },
      },
      undefined,
      '/p/p-2/search',
    );
    await user.type(screen.getByLabelText(/title, author or isbn/i), 'dog');
    await user.click(button('Search'));
    await screen.findByText('Cat Kid');
    const [first, second] = screen.getAllByRole('button', { name: 'Want to read' });
    await user.click(first!);

    await user.click(second!);

    await waitFor(() => expect(noButton('Move it')).toBeNull());
    expect(sent(api, 'ImportBook')).toHaveLength(1);
    expect(sent(api, 'AddToShelf')).toEqual([]);
  });
});

describe('a saved copy of the page', () => {
  const unavailable = (name: string) => button(name).getAttribute('aria-disabled') === 'true';

  it('does not move the book off Read before the answer is in', async () => {
    const page = held();
    const { api, user } = renderAt({ BookPage: page.handler, AddToShelf: reply('addToShelf', []) }, once);
    await open();
    await user.click(button('Want to read'));
    expect(document.activeElement).toBe(question(/^Move it from/));

    expect(unavailable('Move it')).toBe(true);
    await user.click(button('Move it'));
    expect(sent(api, 'AddToShelf')).toEqual([]);

    await page.release(bookPage(once));
    await waitFor(() => expect(unavailable('Move it')).toBe(false));
  });

  it('does not remove a read before the answer is in', async () => {
    const page = held();
    const { api, user } = renderAt({ BookPage: page.handler }, twice);
    await open();
    await user.click(button('Remove the read finished Mar 5, 2026'));

    expect(unavailable('Remove it')).toBe(true);
    await user.click(button('Remove it'));
    expect(sent(api, 'RemoveRead')).toEqual([]);

    await page.release(bookPage(twice));
    await waitFor(() => expect(unavailable('Remove it')).toBe(false));
  });

  it('lets “Keep it” work before the answer is in', async () => {
    const { user } = renderAt({ BookPage: held().handler }, twice);
    await open();

    await user.click(button('Remove the read finished Mar 5, 2026'));
    await user.click(button('Keep it'));

    expect(noButton('Remove it')).toBeNull();
  });

  it('keeps “Remove it” unavailable when the answer is a failure, until a later one arrives', async () => {
    const failed = { errors: [{ message: 'Profile not found', extensions: { code: 'NOT_FOUND' } }] };
    const { api, user } = renderAt({ BookPage: [failed, bookPage(twice)] }, twice);
    await open();
    await screen.findByRole('alert');
    await user.click(button('Remove the read finished Mar 5, 2026'));

    await user.click(button('Remove it'));
    expect(sent(api, 'RemoveRead')).toEqual([]);

    await user.click(button('Try again'));
    await waitFor(() => expect(unavailable('Remove it')).toBe(false));
  });
});

describe('removing a read', () => {
  it('leaves focus going back to “Add an earlier read” after later adds', async () => {
    const thrice = [...twice, read('r-0')];
    const { user } = renderAt({
      BookPage: bookPage(thrice),
      RemoveRead: reply('removeRead', twice),
      AddRead: reply('addRead', thrice),
    });
    await open();
    await user.click(button('Remove one'));
    await user.click(button('Remove it'));
    await waitFor(() => expect(noButton('Remove one')).toBeNull());

    await user.click(button('Add an earlier read'));
    await user.click(button('A while ago'));

    await screen.findByRole('region', { name: 'Read 3 times' });
    await waitFor(() => expect(document.activeElement).toBe(button('Add an earlier read')));
  });

  it('does not have Apollo warn that reads are lost', async () => {
    const warn = vi.spyOn(console, 'warn');
    const { client, user } = renderAt({ BookPage: bookPage(twice), RemoveRead: reply('removeRead', once) });
    await open();

    await user.click(button('Remove the read finished Mar 5, 2026'));
    await user.click(button('Remove it'));
    await waitFor(() => expect(noButton(/^Remove the read/)).toBeNull());

    expect(warn.mock.calls.flat().join(' ')).not.toContain('Cache data may be lost');
    expect(
      client.readFragment({
        id: 'ShelfEntry:e-1',
        fragment: gql`
          fragment Count on ShelfEntry {
            readCount
          }
        `,
      }),
    ).toEqual({
      __typename: 'ShelfEntry',
      readCount: 1,
    });
    warn.mockRestore();
  });
});
