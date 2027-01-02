import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';
import { finishReads, TODAY } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

type Fields = Record<string, unknown>;

const read = (id: string, dateRead: string | null = null) => ({ __typename: 'Read', id, dateStarted: null, dateRead });
const finished = (dateRead: string) => ({ shelf: 'READ', dateRead, readCount: 1, reads: [read('r-1', dateRead)] });
const readAgainNow = {
  shelf: 'CURRENTLY_READING',
  dateStarted: TODAY,
  currentPage: 0,
  readCount: 1,
  reads: [read('r-1', '2026-02-14')],
};
const onRead = finished('2026-02-14');
const justFinished = finished(TODAY);

const entryFields = (over: Fields = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'TO_READ',
  rating: null,
  review: null,
  dateStarted: null,
  dateRead: null,
  readCount: 0,
  currentPage: null,
  currentPercent: null,
  reads: [],
  ...over,
});

const book = {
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
};

const waiting = {
  ...entryFields({ id: 'e-2' }),
  book: { ...book, id: 'b-2', sourceId: 's-2', title: 'Cat Kid' },
};

const shelfReply = (...shelf: unknown[]) => ({
  data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', shelf } },
});
const pageReply = (entry: unknown) => ({ data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry } } });
const bookPage = (over: Fields = {}) => pageReply({ ...entryFields(over), book });
const nextBooks = { data: { profile: { __typename: 'Profile', id: 'p-2', shelf: [waiting] } } };
const reply = (name: string, over: Fields = {}) => ({ data: { [name]: entryFields(over) } });
const added = (over: Fields) => ({ data: { addToShelf: { ...entryFields(over), dateAdded: TODAY, book } } });
const refusal = (message: string, code: string) => ({ errors: [{ message, extensions: { code } }] });
const held = () => {
  let release: (value: unknown) => void = () => {};
  const answer = new Promise((resolve) => (release = resolve));
  return { handler: () => answer, release };
};

const state = (over: Fields = {}) => {
  const { shelf, dateStarted, dateRead, currentPage, currentPercent, reads } = entryFields(over);
  return {
    shelf,
    dateStarted,
    dateRead,
    currentPage,
    currentPercent,
    reads: (reads as ReturnType<typeof read>[]).map(({ __typename, ...one }) => one),
  };
};

const openAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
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
  const sent = (operation: string) =>
    api.calls.flatMap((call, i) => (call.operationName === operation ? [api.variables[i]] : []));
  return Object.assign(api, { sent, router, user: userEvent.setup() });
};

const openMove = async (before: Fields, operation: string, field: string, after: Fields, more: Fields = {}) => {
  const api = openAt('/p/p-2/book/b-1', {
    BookPage: bookPage(before),
    EntryBeforeMove: bookPage(before),
    [operation]: field === 'addToShelf' ? added(after) : reply(field, after),
    UndoMove: reply('undoMove', before),
    ...more,
  });
  await screen.findByRole('heading', { name: 'Dog Man' });
  return api;
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const undoButton = () => screen.queryByRole('button', { name: /^Undo/ });
const panel = (name: string) => within(screen.getByRole('region', { name }));
const onShelf = () => screen.getByText(/On Sam’s shelf:/).textContent;
const besideUndo = () => undoButton()!.parentElement!.textContent;

type Api = Awaited<ReturnType<typeof openMove>>;

const moves: [string, Fields, string, string, Fields, (user: Api['user']) => Promise<unknown>][] = [
  [
    'Start reading',
    {},
    'AddToShelf',
    'addToShelf',
    { shelf: 'CURRENTLY_READING', dateStarted: TODAY },
    (user) => user.click(button('Start reading')),
  ],
  [
    '“Move to”',
    { shelf: 'CURRENTLY_READING', dateStarted: '2026-03-01', currentPage: 40 },
    'AddToShelf',
    'addToShelf',
    { shelf: 'TO_READ', dateStarted: '2026-03-01', currentPage: 40 },
    (user) => user.click(button('Want to read')),
  ],
  [
    'a move back that was asked about',
    onRead,
    'AddToShelf',
    'addToShelf',
    { shelf: 'TO_READ' },
    async (user) => {
      await user.click(button('Want to read'));
      await user.click(button('Move it'));
    },
  ],
  [
    'finishing a while ago',
    {},
    'AddToShelf',
    'addToShelf',
    { shelf: 'READ', readCount: 1, reads: [read('r-9')] },
    async (user) => {
      await user.click(panel('Move to').getByRole('button', { name: 'Read' }));
      await user.click(button('A while ago'));
    },
  ],
  [
    '“I finished it” with an earlier date',
    { shelf: 'CURRENTLY_READING', currentPage: 40 },
    'FinishBook',
    'finishBook',
    { ...finished('2026-03-02'), currentPage: 40 },
    (user) => user.click(button('I finished it')),
  ],
  [
    '“I finished it” today, with its card',
    { shelf: 'CURRENTLY_READING', currentPage: 40 },
    'FinishBook',
    'finishBook',
    { ...justFinished, currentPage: 40 },
    (user) => user.click(button('I finished it')),
  ],
  ['“Read it again”', onRead, 'ReadAgain', 'readAgain', readAgainNow, (user) => user.click(button('Read it again'))],
  [
    '“Stop reading it again”',
    readAgainNow,
    'StopReadingAgain',
    'stopReadingAgain',
    onRead,
    (user) => user.click(button('Stop reading it again')),
  ],
];

describe('undoing a move on the book page', () => {
  it.each(moves)(
    'after %s, sends what the book was and became',
    async (_name, before, operation, field, after, move) => {
      const api = await openMove(before, operation, field, after);
      await move(api.user);
      await api.user.click(await screen.findByRole('button', { name: 'Undo' }));

      await screen.findByText(/^Move undone\./);
      expect(api.sent('UndoMove')).toEqual([{ shelfEntryId: 'e-1', before: state(before), after: state(after) }]);
    },
  );

  it('says so, keeps focus by the words, and offers no undo of the undo', async () => {
    const api = await openMove({}, 'AddToShelf', 'addToShelf', { shelf: 'CURRENTLY_READING' });
    await api.user.click(button('Start reading'));
    await api.user.click(await screen.findByRole('button', { name: 'Undo' }));

    const words = await screen.findByText('Move undone. Back on Want to read');
    expect(words.getAttribute('role')).toBe('status');
    expect(onShelf()).toBe('On Sam’s shelf: Want to read');
    await waitFor(() => expect(document.activeElement).toBe(words.parentElement));
    expect(undoButton()).toBeNull();
  });

  it('keeps Undo beside the message, outside its live region', async () => {
    const api = await openMove({}, 'AddToShelf', 'addToShelf', { shelf: 'CURRENTLY_READING' });
    await api.user.click(button('Start reading'));
    await screen.findByRole('button', { name: 'Undo' });

    expect(besideUndo()).toBe('Moved to Reading nowUndo');
    expect(undoButton()!.closest('[role="status"]')).toBeNull();
  });

  it('sends one undo however often it is pressed, and keeps the button while it saves', async () => {
    const undo = held();
    const api = await openMove(
      {},
      'AddToShelf',
      'addToShelf',
      { shelf: 'CURRENTLY_READING' },
      { UndoMove: undo.handler },
    );
    await api.user.click(button('Start reading'));
    await api.user.dblClick(await screen.findByRole('button', { name: 'Undo' }));
    await api.user.keyboard('{Enter}');

    expect(undoButton()!.getAttribute('aria-disabled')).toBe('true');
    expect(api.sent('UndoMove')).toHaveLength(1);
    undo.release(reply('undoMove'));
    await screen.findByText(/^Move undone\./);
  });

  it('is offered from the keyboard alone', async () => {
    const api = await openMove({}, 'AddToShelf', 'addToShelf', { shelf: 'CURRENTLY_READING' });
    button('Start reading').focus();
    await api.user.keyboard('{Enter}');
    (await screen.findByRole('button', { name: 'Undo' })).focus();
    await api.user.keyboard('{Enter}');

    await screen.findByText(/^Move undone\./);
  });

  it('sends the book as it was just before the move, not as the page last drew it', async () => {
    const before = { shelf: 'CURRENTLY_READING', currentPage: 90 };
    const api = await openMove(
      { shelf: 'CURRENTLY_READING', currentPage: 40 },
      'AddToShelf',
      'addToShelf',
      { shelf: 'TO_READ', currentPage: 90 },
      {
        EntryBeforeMove: bookPage(before),
      },
    );
    await api.user.click(button('Want to read'));
    await api.user.click(await screen.findByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(api.sent('UndoMove')[0]?.before).toEqual(state(before)));
  });

  it('reads the book only after the save ahead of the move is done', async () => {
    const rating = held();
    const api = await openMove(
      { shelf: 'CURRENTLY_READING' },
      'AddToShelf',
      'addToShelf',
      { shelf: 'TO_READ' },
      { RateBook: rating.handler },
    );
    await api.user.click(button('4 stars'));
    await api.user.click(button('Want to read'));

    expect(api.sent('EntryBeforeMove')).toHaveLength(0);
    rating.release(reply('rateBook', { shelf: 'CURRENTLY_READING', rating: 4 }));
    await screen.findByRole('button', { name: 'Undo' });
  });

  it('moves the book with no Undo when it cannot be read first', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = await openMove(
      {},
      'AddToShelf',
      'addToShelf',
      { shelf: 'CURRENTLY_READING' },
      {
        EntryBeforeMove: () => {
          throw new TypeError('Failed to fetch');
        },
      },
    );
    await api.user.click(button('Start reading'));

    await screen.findByText('Moved to Reading now');
    expect(undoButton()).toBeNull();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it.each([
    ['a rating', (user: Api['user']) => user.click(button('4 stars'))],
    [
      'a page',
      async (user: Api['user']) => {
        await user.type(screen.getByLabelText('I’m on page'), '12');
        await user.click(button('Save page'));
      },
    ],
    ['another move', (user: Api['user']) => user.click(button('Want to read'))],
  ])('is withdrawn by %s, and its message stays', async (_name, change) => {
    const api = await openMove(
      {},
      'AddToShelf',
      'addToShelf',
      { shelf: 'CURRENTLY_READING' },
      {
        RateBook: () => new Promise(() => {}),
        LogProgress: () => new Promise(() => {}),
        AddToShelf: [added({ shelf: 'CURRENTLY_READING' }), () => new Promise(() => {})],
      },
    );
    await api.user.click(button('Start reading'));
    await screen.findByRole('button', { name: 'Undo' });
    await change(api.user);

    expect(undoButton()).toBeNull();
  });

  it('stays while a question is only asked', async () => {
    const api = await openMove({ shelf: 'CURRENTLY_READING' }, 'AddToShelf', 'addToShelf', { shelf: 'TO_READ' });
    await api.user.click(button('Want to read'));
    await screen.findByRole('button', { name: 'Undo' });
    await api.user.click(panel('Move to').getByRole('button', { name: 'Read' }));
    await api.user.click(button('Cancel'));

    expect(besideUndo()).toBe('Moved to Want to readUndo');
  });

  it('is gone on a page the reader left and came back to', async () => {
    const api = await openMove({}, 'AddToShelf', 'addToShelf', { shelf: 'CURRENTLY_READING' });
    await api.user.click(button('Start reading'));
    await screen.findByRole('button', { name: 'Undo' });
    await api.router.navigate('/p/p-2/search');
    await screen.findByRole('heading', { name: 'Find a book' });
    await api.router.navigate('/p/p-2/book/b-1');
    await screen.findByRole('heading', { name: 'Dog Man' });

    expect(undoButton()).toBeNull();
  });

  it('says why a changed book was not undone, loads it again and withdraws Undo', async () => {
    const api = await openMove(
      {},
      'AddToShelf',
      'addToShelf',
      { shelf: 'CURRENTLY_READING' },
      {
        BookPage: [bookPage(), bookPage(onRead)],
        UndoMove: refusal('This book has changed since it was moved', 'CONFLICT'),
      },
    );
    await api.user.click(button('Start reading'));
    await api.user.click(await screen.findByRole('button', { name: 'Undo' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This book has changed since it was moved');
    expect(onShelf()).toContain('Read');
    expect(api.sent('BookPage')).toHaveLength(2);
    expect(undoButton()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(alert.previousElementSibling));
  });

  describe('a refusal that comes after a star was pressed', () => {
    const refusedAfterAStar = async () => {
      const undo = held();
      const api = await openMove(
        { shelf: 'CURRENTLY_READING' },
        'AddToShelf',
        'addToShelf',
        { shelf: 'TO_READ' },
        {
          UndoMove: undo.handler,
          RateBook: () => new Promise(() => {}),
        },
      );
      await api.user.click(button('Want to read'));
      await api.user.click(await screen.findByRole('button', { name: 'Undo' }));
      await api.user.click(button('4 stars'));
      undo.release(refusal('Not this time', 'BAD_USER_INPUT'));
      expect((await screen.findByRole('alert')).textContent).toContain('Not this time');
      return api;
    };

    it('still says why', async () => {
      await refusedAfterAStar();
    });

    it('stays while a question is only asked', async () => {
      const api = await refusedAfterAStar();
      await api.user.click(panel('Move to').getByRole('button', { name: 'Read' }));

      expect(screen.getByRole('alert').textContent).toContain('Not this time');
    });

    it('goes at the next change', async () => {
      const api = await refusedAfterAStar();
      await api.user.click(button('2 stars'));

      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('keeps Undo after a dropped connection, to try again', async () => {
    const api = await openMove(
      {},
      'AddToShelf',
      'addToShelf',
      { shelf: 'CURRENTLY_READING' },
      {
        UndoMove: [
          () => {
            throw new TypeError('Failed to fetch');
          },
          reply('undoMove'),
        ],
      },
    );
    await api.user.click(button('Start reading'));
    await api.user.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByRole('alert');
    await api.user.click(button('Undo'));

    await screen.findByText(/^Move undone\./);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('undoing from the finished-book card', () => {
  const reading = { shelf: 'CURRENTLY_READING', currentPage: 40 };
  const finish = async (more: Fields = {}) => {
    const api = await openMove(reading, 'FinishBook', 'finishBook', { ...justFinished, currentPage: 40 }, more);
    await api.user.click(button('I finished it'));
    await screen.findByRole('heading', { name: /You finished/ });
    return api;
  };

  it('puts the words where the card was, ahead of the panels that come back', async () => {
    const api = await finish();
    await api.user.click(button('Undo'));

    const words = await screen.findByText('Move undone. Back on Reading now');
    expect(screen.queryByRole('heading', { name: /You finished/ })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(words.parentElement));
    const after = words.compareDocumentPosition(screen.getByRole('region', { name: 'Progress' }));
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((words.closest('.finished-place') as HTMLElement).style.height).not.toBe('');
  });

  it('has Undo after the next books, so that none of them moves down', async () => {
    await finish({ NextBooks: nextBooks });
    await screen.findByRole('button', { name: 'Start reading Cat Kid' });

    const after = button('Start reading Cat Kid').compareDocumentPosition(button('Undo'));
    expect(after & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('moves Undo to the top of the page when the card is closed', async () => {
    await finish();
    const api = userEvent.setup();
    await api.click(button('Close'));

    expect(besideUndo()).toBe('Moved to ReadUndo');
  });

  it('keeps the card, with the reason, when the undo is refused', async () => {
    const api = await finish({ UndoMove: refusal('Not this time', 'BAD_USER_INPUT') });
    await api.user.click(button('Undo'));

    await screen.findByRole('alert');
    expect(screen.getByRole('heading', { name: /You finished/ })).toBeTruthy();
    expect(button('Undo')).toBeTruthy();
  });

  describe('a book started from it', () => {
    const started = entryFields({ id: 'e-2', shelf: 'CURRENTLY_READING', dateStarted: TODAY });
    const start = async () => {
      const api = await openMove(
        reading,
        'FinishBook',
        'finishBook',
        { ...justFinished, currentPage: 40 },
        {
          NextBooks: nextBooks,
          EntryBeforeMove: [bookPage(reading), pageReply(waiting)],
          AddToShelf: { data: { addToShelf: { ...started, dateAdded: TODAY, book: waiting.book } } },
          UndoMove: reply('undoMove', { id: 'e-2' }),
        },
      );
      await api.user.click(button('I finished it'));
      await api.user.click(await screen.findByRole('button', { name: 'Start reading Cat Kid' }));
      await screen.findByRole('button', { name: 'Undo starting Cat Kid' });
      return api;
    };

    it('takes the place of the finished book’s Undo', async () => {
      await start();
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    });

    it('goes back to Want to read, with no button where Undo was', async () => {
      const api = await start();
      await api.user.click(button('Undo starting Cat Kid'));

      const words = await screen.findByText(/^Back on Want to read/);
      await waitFor(() => expect(document.activeElement).toBe(words));
      expect(screen.queryByRole('button', { name: 'Start reading Cat Kid' })).toBeNull();
      expect(api.sent('UndoMove')).toEqual([
        { shelfEntryId: 'e-2', before: state(), after: state({ shelf: 'CURRENTLY_READING', dateStarted: TODAY }) },
      ]);
    });
  });
});

describe('undoing in the search results', () => {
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
  const moveFromSearch = async (before: Fields | null, after: Fields, shelf: string, undoReply?: unknown) => {
    const onTheShelf = before ? shelfReply({ ...entryFields(before), book }) : shelfReply();
    const api = openAt('/p/p-2/search?q=dog', {
      SearchBooks: { data: { searchBooks: [hit] } },
      SearchShelf: onTheShelf,
      EntryBeforeMove: before ? bookPage(before) : pageReply(null),
      ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
      AddToShelf: added(after),
      UndoMove: undoReply ?? reply('undoMove', before ?? {}),
    });
    const press = await screen.findByRole('button', { name: shelf });
    await waitFor(() => expect(press.hasAttribute('disabled')).toBe(false));
    await api.user.click(press);
    return api;
  };

  it('puts the book back, saying so beside its hit', async () => {
    const api = await moveFromSearch({}, { shelf: 'CURRENTLY_READING' }, 'Reading now');
    await screen.findByRole('button', { name: 'Undo' });
    expect(besideUndo()).toBe('Moved to Reading nowUndo');
    await api.user.click(button('Undo'));

    const words = await screen.findByText('Move undone. Back on Want to read');
    await waitFor(() => expect(document.activeElement).toBe(words.parentElement));
    expect(api.sent('UndoMove')).toEqual([
      { shelfEntryId: 'e-1', before: state(), after: state({ shelf: 'CURRENTLY_READING' }) },
    ]);
    expect(undoButton()).toBeNull();
  });

  describe('a shelf button pressed while the undo is being sent', () => {
    const pressDuringUndo = async (answer: unknown) => {
      const undo = held();
      const api = await moveFromSearch({}, { shelf: 'CURRENTLY_READING' }, 'Reading now', undo.handler);
      await api.user.click(await screen.findByRole('button', { name: 'Undo' }));
      await api.user.click(button('Want to read'));
      expect(button('Want to read').getAttribute('aria-disabled')).toBe('true');
      expect(button('Want to read').hasAttribute('disabled')).toBe(false);
      expect(screen.queryByRole('group', { name: /^Move it from/ })).toBeNull();
      undo.release(answer);
      return api;
    };

    it('does nothing, and the undo goes through', async () => {
      const api = await pressDuringUndo(reply('undoMove'));

      await screen.findByText('Move undone. Back on Want to read');
      expect(api.sent('AddToShelf')).toHaveLength(1);
    });

    it('does nothing, and a failed undo says why', async () => {
      const api = await pressDuringUndo(refusal('Not this time', 'BAD_USER_INPUT'));

      expect((await screen.findByRole('alert')).textContent).toContain('Not this time');
      expect(button('Undo')).toBeTruthy();
      expect(button('Want to read').getAttribute('aria-disabled')).toBe('false');
      expect(api.sent('AddToShelf')).toHaveLength(1);
    });
  });

  it('leaves “Move it”, asked before the undo, unanswerable while it is sent', async () => {
    const api = await moveFromSearch({}, { shelf: 'CURRENTLY_READING' }, 'Reading now', () => new Promise(() => {}));
    await screen.findByRole('button', { name: 'Undo' });
    await api.user.click(button('Want to read'));
    await api.user.click(button('Undo'));
    await api.user.click(button('Move it'));

    expect(api.sent('AddToShelf')).toHaveLength(1);
  });

  it('leaves a finish question, asked before the undo, unanswerable while it is sent', async () => {
    const api = await moveFromSearch(
      { shelf: 'CURRENTLY_READING' },
      { shelf: 'TO_READ' },
      'Want to read',
      () => new Promise(() => {}),
    );
    await api.user.click(button('Move it'));
    await screen.findByRole('button', { name: 'Undo' });
    await api.user.click(button('Read'));
    await api.user.click(button('Undo'));
    await api.user.click(button('Just now'));

    expect(api.sent('AddToShelf')).toHaveLength(1);
  });

  it('is not offered for a book new on the shelf', async () => {
    await moveFromSearch(null, { shelf: 'CURRENTLY_READING' }, 'Reading now');
    await screen.findByText('Added to Reading now');

    expect(undoButton()).toBeNull();
  });

  describe('an undo refused because the book changed elsewhere', () => {
    const refusedUndo = async () => {
      const toRead = shelfReply({ ...entryFields(), book });
      const api = openAt('/p/p-2/search?q=dog', {
        SearchBooks: { data: { searchBooks: [hit, { ...hit, sourceId: 's-2', title: 'Cat Kid' }] } },
        SearchShelf: [toRead, shelfReply({ ...entryFields(onRead), book })],
        EntryBeforeMove: bookPage(),
        ImportBook: { data: { importBook: { __typename: 'Book', id: 'b-1' } } },
        AddToShelf: added({ shelf: 'CURRENTLY_READING' }),
        UndoMove: refusal('This book has changed since it was moved', 'CONFLICT'),
      });
      const moved = within((await screen.findByText('Dog Man')).closest('li')!);
      const other = within(screen.getByText('Cat Kid').closest('li')!);
      const reading = moved.getByRole('button', { name: 'Reading now' });
      await waitFor(() => expect(reading.hasAttribute('disabled')).toBe(false));
      await api.user.click(reading);
      await moved.findByRole('button', { name: 'Undo' });
      await api.user.click(other.getByRole('button', { name: 'Read' }));
      await api.user.click(moved.getByRole('button', { name: 'Undo' }));
      const alert = await screen.findByRole('alert');
      return { api, moved, other, alert };
    };

    it('says why beside its book, and withdraws Undo', async () => {
      const { moved, alert } = await refusedUndo();

      expect(alert.textContent).toContain('This book has changed since it was moved');
      expect(moved.getByRole('alert')).toBe(alert);
      expect(undoButton()).toBeNull();
    });

    it('keeps focus by the reason', async () => {
      const { alert } = await refusedUndo();

      await waitFor(() => expect(document.activeElement).toBe(alert.previousElementSibling));
    });

    it('leaves another book’s question open', async () => {
      const { other } = await refusedUndo();

      expect(other.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
    });

    it('does not ask the catalog again', async () => {
      const { api } = await refusedUndo();

      expect(api.sent('SearchBooks')).toHaveLength(1);
      expect(api.sent('SearchShelf').length).toBeGreaterThan(1);
    });
  });

  it('is offered on the finished-book card, and keeps its space once used', async () => {
    const api = await moveFromSearch({ shelf: 'CURRENTLY_READING' }, justFinished, 'Finished');
    await api.user.click(await screen.findByRole('button', { name: 'Undo' }));

    const words = await screen.findByText('Move undone. Back on Reading now');
    expect(screen.queryByRole('heading', { name: /You finished/ })).toBeNull();
    expect((words.closest('[style]') as HTMLElement).style.height).not.toBe('');
  });
});
