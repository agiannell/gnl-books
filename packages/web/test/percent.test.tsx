import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import Shelves from '../src/Shelves.tsx';
import { fakeApi } from './fakeApi.ts';
import { shelfItem } from './shelfItem.ts';

const { useAuth } = vi.hoisted(() => ({ useAuth: vi.fn() }));
vi.mock('react-oidc-context', () => ({ useAuth }));

const entryFields = (over: object = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf: 'CURRENTLY_READING',
  rating: null,
  review: null,
  dateStarted: null,
  dateRead: null,
  readCount: 0,
  reads: [],
  currentPage: null,
  currentPercent: null,
  ...over,
});
const book = {
  __typename: 'Book',
  id: 'b-1',
  sourceId: '1001',
  title: 'Dog Man',
  subtitle: null,
  authors: ['Dav Pilkey'],
  pages: 300,
  releaseYear: 2016,
  coverUrl: null,
  seriesName: null,
  seriesPosition: null,
  description: null,
};
const sam = { __typename: 'Profile', id: 'p-2', name: 'Sam' };
const family = { __typename: 'Family', id: 'f-1', name: 'The Gnls', today: '2026-12-15', profiles: [] };

const saved = (over: object) => ({ data: { logProgress: entryFields(over) } });

async function openBook(entry: object = {}, handlers: Parameters<typeof fakeApi>[0] = {}) {
  useAuth.mockReturnValue({ isLoading: false, isAuthenticated: true });
  const api = fakeApi({
    Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
    Family: { data: { family } },
    BookPage: { data: { profile: { ...sam, entry: { ...entryFields(entry), book } } } },
    ReadingProgress: { data: { readingProgress: [] } },
    ...handlers,
  });
  const session = createParentSession();
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes, { initialEntries: ['/p/p-2/book/b-1'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  const panel = within(await screen.findByRole('region', { name: 'Progress' }));
  const sent = () => api.variables.filter((_, index) => api.calls[index]!.operationName === 'LogProgress');
  return { api, user: userEvent.setup(), panel, sent };
}

describe('the progress field', () => {
  it.each([
    ['pages for a book with no progress', {}, 'I’m on page'],
    ['pages after a page', { currentPage: 30 }, 'I’m on page'],
    ['a percentage after a percentage', { currentPercent: 40 }, 'I’m at percent'],
    ['a percentage after 0 percent', { currentPercent: 0 }, 'I’m at percent'],
  ])('opens on %s', async (_name, entry, label) => {
    const { panel } = await openBook(entry);

    expect(panel.getByRole('textbox', { name: label })).toBeDefined();
  });

  it('switches to the other kind, empty and with focus', async () => {
    const { user, panel } = await openBook();
    await user.type(panel.getByRole('textbox'), '40');

    await user.click(panel.getByRole('button', { name: 'Use a percentage' }));

    const field = panel.getByRole('textbox', { name: 'I’m at percent' }) as HTMLInputElement;
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
  });

  it('switches back from the keyboard', async () => {
    const { user, panel } = await openBook({ currentPercent: 40 });
    panel.getByRole('button', { name: 'Use a page number' }).focus();

    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(panel.getByRole('textbox', { name: 'I’m on page' }));
  });

  it('clears its message when switched', async () => {
    const { user, panel } = await openBook();
    await user.type(panel.getByRole('textbox'), 'x{Enter}');
    expect(panel.getByRole('alert').textContent).toBe('The page must be a whole number');

    await user.click(panel.getByRole('button', { name: 'Use a percentage' }));

    expect(panel.queryByRole('alert')).toBeNull();
  });

  it('saves a percentage and shows it with a bar and no page', async () => {
    const { user, panel, sent } = await openBook({ currentPage: 30 }, { LogProgress: saved({ currentPercent: 40 }) });
    await user.click(panel.getByRole('button', { name: 'Use a percentage' }));

    await user.type(panel.getByRole('textbox'), '40');
    await user.click(panel.getByRole('button', { name: 'Save percent' }));

    await panel.findByText('Percentage saved');
    expect(sent()).toEqual([{ shelfEntryId: 'e-1', percent: 40 }]);
    expect(panel.getByText('40%')).toBeDefined();
    expect(panel.queryByText(/^Page /)).toBeNull();
    const bar = document.querySelector('progress')!;
    expect([bar.value, bar.max]).toEqual([40, 100]);
  });

  it.each(['12.5', 'ten', ''])('refuses “%s” as a percentage without sending it', async (typed) => {
    const { user, panel, sent } = await openBook({ currentPercent: 40 });
    if (typed) await user.type(panel.getByRole('textbox'), typed);

    await user.click(panel.getByRole('button', { name: 'Save percent' }));

    expect(panel.getByRole('alert').textContent).toBe('The percentage must be a whole number from 0 to 100');
    expect(sent()).toEqual([]);
  });

  it('sends a page and then a percentage in that order, and confirms only the last', async () => {
    let answer = () => {};
    const held = new Promise((resolve) => (answer = () => resolve(saved({ currentPage: 40 }))));
    let calls = 0;
    const { user, panel, sent } = await openBook(
      {},
      { LogProgress: () => (calls++ ? saved({ currentPercent: 40 }) : held) },
    );

    await user.type(panel.getByRole('textbox'), '40{Enter}');
    await user.click(panel.getByRole('button', { name: 'Use a percentage' }));
    // The same number as the page still being sent.
    await user.type(panel.getByRole('textbox'), '40{Enter}');
    expect(sent()).toEqual([{ shelfEntryId: 'e-1', page: 40 }]);
    await act(async () => answer());

    await panel.findByText('Percentage saved');
    expect(sent()).toEqual([
      { shelfEntryId: 'e-1', page: 40 },
      { shelfEntryId: 'e-1', percent: 40 },
    ]);
    expect(panel.queryByText('Page saved')).toBeNull();
  });

  it('keeps what was typed in the other kind when an earlier save answers', async () => {
    let answer = () => {};
    const held = new Promise((resolve) => (answer = () => resolve(saved({ currentPage: 40 }))));
    const { user, panel } = await openBook({}, { LogProgress: () => held });
    await user.type(panel.getByRole('textbox'), '40{Enter}');
    await user.click(panel.getByRole('button', { name: 'Use a percentage' }));
    await user.type(panel.getByRole('textbox'), '40');

    await act(async () => answer());

    await panel.findByText('Page saved');
    expect((panel.getByRole('textbox') as HTMLInputElement).value).toBe('40');
  });
});

describe('a percentage elsewhere', () => {
  it('lists each day as it was entered', async () => {
    const readingProgress = [
      { day: '2026-12-02', page: null, percent: 40 },
      { day: '2026-12-01', page: 30, percent: null },
    ];
    const { panel } = await openBook({ currentPercent: 40 }, { ReadingProgress: { data: { readingProgress } } });

    const days = await panel.findByRole('list', { name: 'Your progress so far' });

    expect(
      within(days)
        .getAllByRole('listitem')
        .map((day) => day.textContent),
    ).toEqual(['Dec 2, 202640%', 'Dec 1, 2026Page 30']);
  });

  it('asks before stopping a second read', async () => {
    const reads = [{ __typename: 'Read', id: 'r-1', dateStarted: null, dateRead: '2026-02-14' }];
    const { user } = await openBook({ currentPercent: 40, reads });

    await user.click(screen.getByRole('button', { name: 'Stop reading it again' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Keep reading' })).toBeDefined());
  });

  it('shows on the shelves with a bar', () => {
    render(
      <Shelves
        items={[shelfItem({ shelf: 'CURRENTLY_READING', currentPercent: 40 })]}
        profileId="p-2"
        readerName="Sam"
      />,
      {
        wrapper: ({ children }) => <RouterProvider router={createMemoryRouter([{ path: '/', element: children }])} />,
      },
    );

    expect(screen.getByText('40%')).toBeDefined();
    const bar = document.querySelector('progress')!;
    expect([bar.value, bar.max]).toEqual([40, 100]);
  });
});
