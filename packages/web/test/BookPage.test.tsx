import { gql } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { UNREACHABLE } from '../src/errors.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { BookPageDocument } from '../src/queries.generated.ts';
import { routes } from '../src/routes.tsx';
import { dayBox, findInPanel, openDayBox, region, yearBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads } from './finishReads.ts';
import { noProgress } from './noProgress.ts';

// Locked by default, as a child at the computer finds it; `unlocked` starts a parent's session. The first
// click in an unlocked session asks for a fresh token (that has its own tests), so it is answered here.
const renewed = () => ({
  data: {
    renewParentUnlock: {
      __typename: 'ParentUnlock',
      token: 'parent',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  },
});
const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0], options: { unlocked?: boolean } = {}) => {
  const api = fakeApi({ RenewParentUnlock: renewed, ...finishReads, ...noProgress, ...handlers });
  const session = createParentSession();
  if (options.unlocked) session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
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
  return Object.assign(api, { client, router });
};

const read = (id: string, dateRead: unknown = null, dateStarted: unknown = null) => ({
  __typename: 'Read',
  id,
  dateStarted,
  dateRead,
});

const entryFields = (over: Record<string, unknown> = {}) => ({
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
  // As the API does, a book on Read has at least the one read.
  reads: over.shelf === 'READ' ? [read('r-1', over.dateRead, over.dateStarted)] : [],
  ...over,
});

const bookPage = (entry: Record<string, unknown> = {}, bookOver: Record<string, unknown> = {}) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: {
        ...entryFields(entry),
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
          seriesName: 'Dog Man',
          seriesPosition: 1,
          description: 'A hero with a dog’s head.',
          ...bookOver,
        },
      },
    },
  },
});

const notOnShelf = { data: { profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', entry: null } } };

const reply = (name: string, over: Record<string, unknown> = {}) => ({ data: { [name]: entryFields(over) } });
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const PATH = '/p/p-2/book/b-1';
// The history is read again after a save, so it is left out of what a test says was sent.
const callsButHistory = (api: ReturnType<typeof fakeApi>) =>
  api.calls.flatMap((call, index) => (call.operationName === 'ReadingProgress' ? [] : [{ ...call, index }]));
const lastCall = (api: ReturnType<typeof fakeApi>) => api.variables[callsButHistory(api).at(-1)!.index];
const names = (api: ReturnType<typeof fakeApi>) => callsButHistory(api).map((c) => c.operationName);
const datesStatus = () => within(screen.getByRole('region', { name: 'Edit dates' })).getByRole('status');

describe('BookPage', () => {
  it('shows the book and where it is on the reader’s shelf, asking for the profile in the address', async () => {
    const api = renderAt(PATH, { BookPage: bookPage() });
    expect(await screen.findByRole('heading', { name: 'Dog Man' })).toBeTruthy();
    expect(screen.getByText('by Dav Pilkey')).toBeTruthy();
    expect(screen.getByText('Dog Man #1')).toBeTruthy();
    expect(screen.getByText('2016 · 240 pages')).toBeTruthy();
    expect(screen.getByText('A hero with a dog’s head.')).toBeTruthy();
    expect(screen.getByText(/On Sam’s shelf:/).textContent).toBe('On Sam’s shelf: Want to read');
    expect(api.variables[0]).toEqual({ id: 'p-2', bookId: 'b-1' });
  });

  it('shows the book’s cover, or a plain tile when it has none', async () => {
    renderAt(PATH, { BookPage: bookPage({}, { coverUrl: 'https://assets.hardcover.app/books/1/cover.jpg' }) });
    await screen.findByRole('heading', { name: 'Dog Man' });
    expect(document.querySelector('.cover img')!.getAttribute('src')).toBe(
      'https://assets.hardcover.app/books/1/cover.jpg',
    );
    expect(document.querySelector('.cover-lg')).not.toBeNull();
  });

  it('shows a plain tile when the book has no cover', async () => {
    renderAt(PATH, { BookPage: bookPage() });
    await screen.findByRole('heading', { name: 'Dog Man' });
    expect(document.querySelector('.cover img')).toBeNull();
    expect(document.querySelector('.cover-placeholder')).not.toBeNull();
  });

  it('says so when the book is not on that reader’s shelves', async () => {
    const api = renderAt('/p/p-2/book/other', { BookPage: notOnShelf });
    expect(await screen.findByRole('heading', { name: 'Book not found' })).toBeTruthy();
    expect(api.variables[0]).toEqual({ id: 'p-2', bookId: 'other' });
    expect(screen.getByText('This book is not on Sam’s shelves.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to the shelves' }).getAttribute('href')).toBe('/p/p-2');
  });

  it('shows the not-found page for a profile that is not in the family', async () => {
    renderAt(PATH, { BookPage: { data: { profile: null } } });
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeTruthy();
  });

  it('shows the API’s message when the page cannot load', async () => {
    renderAt(PATH, { BookPage: failure('boom') });
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
  });

  describe('rating', () => {
    it('rates the book and shows the stars, then clears them', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ' }),
        RateBook: [reply('rateBook', { shelf: 'READ', rating: 4 }), reply('rateBook', { shelf: 'READ' })],
      });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(screen.getByRole('button', { name: '4 stars' }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '4 stars' }).getAttribute('aria-pressed')).toBe('true'),
      );
      expect(api.variables[1]).toEqual({ shelfEntryId: 'e-1', rating: 4 });
      expect(screen.getByRole('button', { name: '5 stars' }).getAttribute('aria-pressed')).toBe('false');
      expect(screen.getByText('4 out of 5 stars')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Clear rating' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear rating' })).toBeNull());
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', rating: null });
    });

    // What this guards against is an unhandled rejection, which fails the run.
    it('raises nothing when the page is left while “Clear rating” is being saved', async () => {
      let answer: () => void = () => {};
      const cleared = new Promise((resolve) => (answer = () => resolve(reply('rateBook'))));
      const api = renderAt(PATH, { BookPage: bookPage({ rating: 4 }), RateBook: () => cleared });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Clear rating' }));
      cleanup();
      await act(async () => answer());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(names(api)).toContain('RateBook');
    });

    it('fills exactly as many stars as the rating', async () => {
      renderAt(PATH, { BookPage: bookPage({ rating: 3 }) });
      await screen.findByRole('heading', { name: 'Dog Man' });
      const glyphs = [1, 2, 3, 4, 5].map(
        (n) => screen.getByRole('button', { name: `${n} ${n === 1 ? 'star' : 'stars'}` }).textContent,
      );
      expect(glyphs).toEqual(['★', '★', '★', '☆', '☆']);
    });

    it('offers no way to clear a rating that is not set', async () => {
      renderAt(PATH, { BookPage: bookPage() });
      await screen.findByRole('heading', { name: 'Dog Man' });
      expect(screen.queryByRole('button', { name: 'Clear rating' })).toBeNull();
    });

    it('shows the API’s message when rating fails and keeps the old rating', async () => {
      renderAt(PATH, { BookPage: bookPage({ rating: 2 }), RateBook: failure('Shelf entry not found') });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(screen.getByRole('button', { name: '5 stars' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Shelf entry not found');
      expect(screen.getByRole('button', { name: '2 stars' }).getAttribute('aria-pressed')).toBe('true');
    });

    it('says the server could not be reached when the connection drops', async () => {
      const offline = () => {
        throw new TypeError('Failed to fetch');
      };
      renderAt(PATH, { BookPage: bookPage({ rating: 2 }), RateBook: offline });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(screen.getByRole('button', { name: '5 stars' }));
      expect((await screen.findByRole('alert')).textContent).toBe(UNREACHABLE);
    });
  });

  describe('edits', () => {
    it('that move the book wait for each other', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        AddToShelf: () => new Promise(() => {}),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      const finished = screen.getByRole('button', { name: 'I finished it' });
      expect(finished.getAttribute('aria-disabled')).toBe('true');
      await user.click(finished);
      await user.click(screen.getByRole('button', { name: 'Want to read' }));
      expect(names(api)).toEqual(['BookPage', 'EntryBeforeMove', 'AddToShelf']);
    });

    it.each(['Save page', 'I finished it', 'Want to read'])('leave “%s” on while a rating is saved', async (name) => {
      renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING' }), RateBook: () => new Promise(() => {}) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: '4 stars' }));
      const button = screen.getByRole('button', { name });
      expect(button.hasAttribute('disabled')).toBe(false);
      expect(button.getAttribute('aria-disabled')).not.toBe('true');
    });

    it('leave the rating on while the book is moved', async () => {
      renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING' }), AddToShelf: () => new Promise(() => {}) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      expect((screen.getByRole('button', { name: '5 stars' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('stop showing an earlier failure once the next one works', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ' }),
        RateBook: [failure('Shelf entry not found'), reply('rateBook', { shelf: 'READ', rating: 5 })],
      });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(screen.getByRole('button', { name: '5 stars' }));
      await screen.findByRole('alert');
      await user.click(screen.getByRole('button', { name: '5 stars' }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
  });

  it('asks the API again each time the page is opened, so changes made elsewhere show', async () => {
    const profile = (shelf: unknown[]) => ({
      data: {
        family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
        profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: null, color: null, goal: null, shelf },
      },
    });
    const api = renderAt('/p/p-2', {
      ProfilePage: profile([
        {
          ...entryFields(),
          dateRead: null,
          book: {
            __typename: 'Book',
            id: 'b-1',
            title: 'Dog Man',
            authors: ['Dav Pilkey'],
            pages: 240,
            coverUrl: null,
            seriesName: null,
            seriesPosition: null,
          },
        },
      ]),
      BookPage: [bookPage({ rating: null }), bookPage({ rating: 3 })],
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
    await screen.findByRole('heading', { name: 'Dog Man' });
    await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));
    await user.click(await screen.findByRole('link', { name: 'Dog Man' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '3 stars' }).getAttribute('aria-pressed')).toBe('true'),
    );
    expect(names(api).filter((n) => n === 'BookPage')).toHaveLength(2);
  });

  describe('review', () => {
    it('shows the whole review box to someone who tabs back to it', async () => {
      renderAt(PATH, { BookPage: bookPage({ review: 'Fun' }) });
      const user = userEvent.setup();
      const box = await screen.findByLabelText(/what did you think/i);
      screen.getByRole('button', { name: 'Save review' }).focus();
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
      await user.tab({ shift: true });
      expect(scroll.mock.contexts).toEqual([box]);
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      scroll.mockRestore();
    });

    it('saves the trimmed review, and only offers to save when it changed', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ review: 'Fun' }),
        ReviewBook: reply('reviewBook', { review: 'Very fun' }),
      });
      const user = userEvent.setup();
      const box = (await screen.findByLabelText(/what did you think/i)) as HTMLTextAreaElement;
      const save = screen.getByRole('button', { name: 'Save review' });
      expect(box.value).toBe('Fun');
      expect(save.getAttribute('aria-disabled')).toBe('true');
      await user.type(box, ' ');
      expect(save.getAttribute('aria-disabled')).toBe('true');
      await user.click(save);
      expect(names(api)).toEqual(['BookPage']);
      await user.clear(box);
      await user.type(box, '  Very fun ');
      expect(save.getAttribute('aria-disabled')).toBe('false');
      await user.click(save);
      await waitFor(() => expect(box.value).toBe('Very fun'));
      expect(save.getAttribute('aria-disabled')).toBe('true');
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', review: 'Very fun' });
    });

    it('clears a review by saving it empty', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ review: 'Fun' }),
        ReviewBook: reply('reviewBook', { review: null }),
      });
      const user = userEvent.setup();
      await user.clear(await screen.findByLabelText(/what did you think/i));
      await user.click(screen.getByRole('button', { name: 'Save review' }));
      await user.click(screen.getByRole('button', { name: 'Remove it' }));
      await waitFor(() => expect(names(api)).toContain('ReviewBook'));
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', review: '' });
    });

    it('keeps what was typed when saving fails, and says why', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ' }),
        ReviewBook: failure('Review must be at most 5000 characters'),
      });
      const user = userEvent.setup();
      await user.type(await screen.findByLabelText(/what did you think/i), 'Good');
      await user.click(screen.getByRole('button', { name: 'Save review' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Review must be at most 5000');
      expect((screen.getByLabelText(/what did you think/i) as HTMLTextAreaElement).value).toBe('Good');
    });

    const open = async (handlers: Parameters<typeof fakeApi>[0]) => {
      const api = renderAt(PATH, handlers);
      const user = userEvent.setup();
      const box = (await screen.findByLabelText(/what did you think/i)) as HTMLTextAreaElement;
      const save = screen.getByRole('button', { name: 'Save review' });
      return { api, user, box, save };
    };
    const reviewShown = () => (screen.getByLabelText(/what did you think/i) as HTMLTextAreaElement).value;
    const savedAs = (review: string | null) => reply('reviewBook', { review });
    const held = () => {
      let release: (value: unknown) => void = () => {};
      const answer = new Promise((resolve) => (release = resolve));
      return { handler: () => answer, release };
    };
    const changedElsewhere = () => [bookPage({ review: 'Fun' }), bookPage({ review: 'From elsewhere', rating: 3 })];
    const startSaving = async (first: string) => {
      const saving = held();
      const page = await open({
        BookPage: changedElsewhere(),
        ReviewBook: saving.handler,
      });
      await page.user.clear(page.box);
      await page.user.type(page.box, first);
      await page.user.click(page.save);
      return { ...page, release: () => saving.release(savedAs(first.trim())) };
    };
    const refresh = async (api: ReturnType<typeof renderAt>) => {
      await act(() =>
        api.client.query({
          query: BookPageDocument,
          variables: { id: 'p-2', bookId: 'b-1' },
          fetchPolicy: 'network-only',
        }),
      );
      // The cache has the new page before React has rendered it.
      await screen.findByText('3 out of 5 stars');
    };
    const settled = () => screen.findByText('Review saved');

    it('keeps focus on the button after a save from the keyboard', async () => {
      const { user, box, save } = await open({
        BookPage: bookPage({ shelf: 'READ' }),
        ReviewBook: reply('reviewBook', { shelf: 'READ', review: 'Good' }),
      });
      await user.type(box, 'Good');
      await user.tab();
      await user.keyboard('{Enter}');
      await settled();
      expect(save.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(save);
    });

    it('keeps what is typed while a save is running, and offers to save it', async () => {
      const { user, box, save, release } = await startSaving('Very fun');
      await user.type(box, '!');
      release();
      await settled();
      expect(reviewShown()).toBe('Very fun!');
      expect(save.getAttribute('aria-disabled')).toBe('false');
      expect(document.activeElement).toBe(box);
    });

    it('keeps the old review typed back while a save is running', async () => {
      const { user, box, release } = await startSaving('Very fun');
      await user.clear(box);
      await user.type(box, 'Fun');
      release();
      await settled();
      expect(reviewShown()).toBe('Fun');
    });

    it('sends one save however often the button is pressed while it runs', async () => {
      const { api, user, save, release } = await startSaving('Very fun');
      await user.click(save);
      expect(names(api)).toEqual(['BookPage', 'ReviewBook']);
      release();
      await settled();
    });

    it('keeps newer typing when a refresh lands during a save', async () => {
      const { api, user, box, release } = await startSaving('Very fun');
      await user.clear(box);
      await user.type(box, 'Fun');
      await refresh(api);
      expect(reviewShown()).toBe('Fun');
      release();
      await settled();
      expect(reviewShown()).toBe('Fun');
    });

    it('keeps newer typing when a refresh lands after a save', async () => {
      const { api, user, box, release } = await startSaving('Very fun');
      await user.type(box, '!');
      release();
      await settled();
      await refresh(api);
      expect(reviewShown()).toBe('Very fun!');
    });

    it('shows a review changed elsewhere when nothing typed is unsaved', async () => {
      const { api, user, box } = await open({ BookPage: changedElsewhere() });
      await user.type(box, '!{Backspace}');
      await refresh(api);
      await waitFor(() => expect(reviewShown()).toBe('From elsewhere'));
    });

    it('shows a review changed elsewhere after a refused save, once nothing typed is unsaved', async () => {
      const { api, user, box, save } = await open({ BookPage: changedElsewhere(), ReviewBook: failure('Too long') });
      await user.type(box, '!');
      await user.click(save);
      await screen.findByRole('alert');
      await user.type(box, '{Backspace}');
      await refresh(api);
      await waitFor(() => expect(reviewShown()).toBe('From elsewhere'));
    });

    it('keeps unsaved typing when the review changed elsewhere', async () => {
      const { api, user, box, save } = await open({ BookPage: changedElsewhere() });
      await user.type(box, '!');
      await refresh(api);
      expect(reviewShown()).toBe('Fun!');
      expect(save.getAttribute('aria-disabled')).toBe('false');
    });

    it('shows a review changed elsewhere after its own save, once nothing typed is unsaved', async () => {
      const { api, user, box, save } = await open({ BookPage: changedElsewhere(), ReviewBook: savedAs('Good') });
      await user.clear(box);
      await user.type(box, 'Good');
      await user.click(save);
      await settled();
      await user.type(box, '!{Backspace}');
      await refresh(api);
      expect(reviewShown()).toBe('From elsewhere');
    });

    it('drops the refusal once the reader types', async () => {
      const { user, box, save } = await open({
        BookPage: bookPage({ review: 'Fun' }),
        ReviewBook: failure('Too long'),
      });
      await user.type(box, '!');
      await user.click(save);
      await screen.findByRole('alert');
      await user.type(box, '{Backspace}');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says why a save was refused inside its own panel, keeping focus in place', async () => {
      const { user, box, save } = await open({
        BookPage: bookPage({ shelf: 'READ' }),
        ReviewBook: failure('Too long'),
      });
      await user.type(box, 'Good');
      await user.click(save);
      const panel = within(screen.getByRole('region', { name: 'Review' }));
      expect((await panel.findByRole('alert')).textContent).toContain('Too long');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(document.activeElement).toBe(save);
    });

    it('scrolls a refusal onto the screen, no further than needed', async () => {
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
      const { user, box, save } = await open({
        BookPage: bookPage({ shelf: 'READ' }),
        ReviewBook: failure('Too long'),
      });
      await user.type(box, 'Good');
      await user.click(save);
      const alert = await screen.findByRole('alert');
      expect((scroll.mock.contexts[0] as HTMLElement).contains(alert)).toBe(true);
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
      scroll.mockRestore();
    });

    it('drops the refusal on the next try', async () => {
      const { user, box, save } = await open({
        BookPage: bookPage({ shelf: 'READ' }),
        ReviewBook: [failure('Too long'), reply('reviewBook', { shelf: 'READ', review: 'Good' })],
      });
      await user.type(box, 'Good');
      await user.click(save);
      await screen.findByRole('alert');
      await user.click(save);
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    describe('asking before it is removed or much shortened', () => {
      const LONG = 'a'.repeat(40);
      const REMOVE = 'Remove your review?';
      const SHORTEN = 'Replace your review with a much shorter one?';
      const question = () => screen.queryByRole('group', { name: /your review/ });
      const answer = (name: string) => screen.getByRole('button', { name });
      const sent = (api: ReturnType<typeof renderAt>) => names(api).filter((name) => name === 'ReviewBook');
      const write = async (user: ReturnType<typeof userEvent.setup>, box: HTMLTextAreaElement, text: string) => {
        await user.clear(box);
        if (text) await user.type(box, text);
      };
      const ask = async (review: string, text: string, handlers: Parameters<typeof fakeApi>[0] = {}) => {
        const page = await open({
          BookPage: bookPage({ review }),
          ReviewBook: savedAs(text.trim() || null),
          ...handlers,
        });
        await write(page.user, page.box, text);
        await page.user.click(page.save);
        return page;
      };

      it('asks before an empty review replaces a saved one, and sends nothing yet', async () => {
        const { api, save } = await ask('Fun', '');
        expect(document.activeElement).toBe(screen.getByRole('group', { name: REMOVE }));
        expect(answer('Remove it')).toBeTruthy();
        expect(save.getAttribute('aria-expanded')).toBe('true');
        expect(sent(api)).toEqual([]);
      });

      it('leaves what was typed and returns to the button on “Keep it”', async () => {
        const { api, user, box, save } = await ask(LONG, 'Short');
        await user.click(answer('Keep it'));
        expect(question()).toBeNull();
        expect(box.value).toBe('Short');
        expect(document.activeElement).toBe(save);
        expect(sent(api)).toEqual([]);
      });

      it.each([
        { text: '', yes: 'Remove it', confirmation: 'Review removed' },
        { text: 'Short', yes: 'Replace it', confirmation: 'Review saved' },
      ])('saves on “$yes”, keeping focus on the button', async ({ text, yes, confirmation }) => {
        const { api, user, save } = await ask(LONG, text);
        await user.click(answer(yes));
        await screen.findByText(confirmation);
        expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', review: text });
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(save);
      });

      it('sends one save when “yes” is pressed twice', async () => {
        const { api, user } = await ask('Fun', '', { ReviewBook: held().handler });
        await user.dblClick(answer('Remove it'));
        expect(sent(api)).toEqual(['ReviewBook']);
        expect(question()).not.toBeNull();
      });

      it('shows a refusal, keeping the question, what was typed and the focus', async () => {
        const { user, box } = await ask(LONG, 'Short', { ReviewBook: failure('Too long') });
        await user.click(answer('Replace it'));
        expect((await screen.findByRole('alert')).textContent).toContain('Too long');
        expect(box.value).toBe('Short');
        expect(document.activeElement).toBe(answer('Replace it'));
      });

      it('drops the refusal on “Keep it”', async () => {
        const { user } = await ask(LONG, 'Short', { ReviewBook: failure('Too long') });
        await user.click(answer('Replace it'));
        await screen.findByRole('alert');
        await user.click(answer('Keep it'));
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('closes on a second press of the button, sending nothing', async () => {
        const { api, user, save } = await ask('Fun', '');
        await user.click(save);
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(save);
        expect(sent(api)).toEqual([]);
      });

      it('sends nothing on a double press', async () => {
        const { api, user, box, save } = await open({ BookPage: bookPage({ review: 'Fun' }) });
        await user.clear(box);
        await user.dblClick(save);
        expect(sent(api)).toEqual([]);
      });

      it('is not answered by a second Enter', async () => {
        const { api, user, box, save } = await open({ BookPage: bookPage({ review: 'Fun' }) });
        await user.clear(box);
        save.focus();
        await user.keyboard('{Enter}{Enter}');
        expect(question()).not.toBeNull();
        expect(sent(api)).toEqual([]);
      });

      it('closes when the reader goes on typing', async () => {
        const { user, box } = await ask('Fun', '');
        await user.type(box, 'N');
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(box);
      });

      it('closes when the saved review changes elsewhere, and returns to the button', async () => {
        const { api, user, box, save } = await open({ BookPage: changedElsewhere() });
        await write(user, box, '');
        await user.click(save);
        await refresh(api);
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(save);
      });

      it.each([
        { case: 'a saved review of 39 characters cut short', review: 'a'.repeat(39), text: 'a', asked: null },
        { case: 'a saved review of 40 characters cut to 19', review: LONG, text: 'a'.repeat(19), asked: SHORTEN },
        { case: 'a saved review cut to exactly half', review: LONG, text: 'a'.repeat(20), asked: null },
        { case: 'spaces that pad a much shorter review', review: LONG, text: `a${' '.repeat(30)}`, asked: SHORTEN },
        { case: 'a longer review', review: LONG, text: 'b'.repeat(41), asked: null },
      ])('for $case, asks: $asked', async ({ review, text, asked }) => {
        const { api } = await ask(review, text);
        if (asked) expect(screen.getByRole('group', { name: asked })).toBeTruthy();
        else await waitFor(() => expect(sent(api)).toEqual(['ReviewBook']));
        expect(question() === null).toBe(asked === null);
      });

      it('compares with a review that is still on its way', async () => {
        const saving = held();
        const { user, box, save } = await open({
          BookPage: bookPage({ shelf: 'READ' }),
          ReviewBook: saving.handler,
        });
        await write(user, box, LONG);
        await user.click(save);
        await write(user, box, 'Short');
        await user.click(save);
        expect(screen.getByRole('group', { name: SHORTEN })).toBeTruthy();
        await act(async () => saving.release(reply('reviewBook', { shelf: 'READ', review: LONG })));
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        expect(screen.getByRole('group', { name: SHORTEN })).toBeTruthy();
      });
    });

    it('shows the other book’s review when going straight to another book', async () => {
      const page = ({ bookId }: Record<string, unknown>) =>
        bookId === 'b-2' ? bookPage({ id: 'e-2', review: 'Scary' }, { id: 'b-2' }) : bookPage({ review: 'Fun' });
      const { api, user, box } = await open({ BookPage: page });
      await user.type(box, ' unsaved');
      await act(() => api.router.navigate('/p/p-2/book/b-2'));
      await waitFor(() => expect(reviewShown()).toBe('Scary'));
    });
  });

  describe('progress', () => {
    it('logs the page, shows it against the book’s length, and clears the box', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        LogProgress: reply('logProgress', { shelf: 'CURRENTLY_READING', currentPage: 120 }),
      });
      const user = userEvent.setup();
      const box = (await screen.findByLabelText(/i’m on page/i)) as HTMLInputElement;
      await user.type(box, ' 120 ');
      await user.click(screen.getByRole('button', { name: 'Save page' }));
      expect(await screen.findByText('Page 120 of 240 (50%)')).toBeTruthy();
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', page: 120 });
      expect(api.queries[callsButHistory(api).at(-1)!.index]).toContain('source: WEB');
      expect(box.value).toBe('');
    });

    it('shows just the page when the book’s length is not known', async () => {
      renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING', currentPage: 30 }, { pages: null }) });
      expect(await screen.findByText('Page 30')).toBeTruthy();
    });

    it.each(['', 'abc', '12.5', '-3'])('does not send %j as a page', async (text) => {
      const api = renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING' }) });
      const user = userEvent.setup();
      if (text) await user.type(await screen.findByLabelText(/i’m on page/i), text);
      await user.click(await screen.findByRole('button', { name: 'Save page' }));
      expect((await screen.findByRole('alert')).textContent).toBe('The page must be a whole number');
      expect(names(api)).toEqual(['BookPage']);
    });

    it('shows the API’s reason when the page is refused and keeps what was typed', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        LogProgress: failure('This book has 240 pages'),
      });
      const user = userEvent.setup();
      const box = (await screen.findByLabelText(/i’m on page/i)) as HTMLInputElement;
      await user.type(box, '999');
      await user.click(screen.getByRole('button', { name: 'Save page' }));
      expect((await screen.findByRole('alert')).textContent).toContain('This book has 240 pages');
      expect(box.value).toBe('999');
    });
  });

  describe('finishing', () => {
    it('finishes the book for today when no date is given, and swaps the finishing controls for the date', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-11-10' }),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));
      expect(await screen.findByText(/Finished Nov 10, 2026/)).toBeTruthy();
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', dateRead: null });
      expect(screen.queryByRole('button', { name: 'I finished it' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save page' })).toBeNull();
      expect(screen.getByText(/On Sam’s shelf:/).textContent).toContain('Read');
    });

    it('sends the date the reader picked', async () => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-02-14' }),
      });
      const user = userEvent.setup();
      const date = dayBox('Finish date', await findInPanel('Finished?', 'Finish date'));
      await user.type(date, '2026-02-14');
      await user.click(screen.getByRole('button', { name: 'I finished it' }));
      expect(await screen.findByText(/Finished Feb 14, 2026/)).toBeTruthy();
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', dateRead: '2026-02-14' });
    });

    it('shows the API’s message for a date in the future and leaves the book where it was', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: failure('A book cannot be finished on a day that has not happened yet'),
      });
      const user = userEvent.setup();
      await user.type(dayBox('Finish date', await findInPanel('Finished?', 'Finish date')), '2999-01-01');
      await user.click(screen.getByRole('button', { name: 'I finished it' }));
      expect((await screen.findByRole('alert')).textContent).toContain('has not happened yet');
      expect(screen.getByText(/On Sam’s shelf:/).textContent).toBe('On Sam’s shelf: Reading now');
    });

    it('shows a finished book’s date and no finishing or progress controls', async () => {
      renderAt(PATH, { BookPage: bookPage({ shelf: 'READ', dateRead: '2026-02-14', rating: 5 }) });
      expect(await screen.findByText(/Finished Feb 14, 2026/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'I finished it' })).toBeNull();
      expect(screen.queryByLabelText(/i’m on page/i)).toBeNull();
    });
  });

  describe('what each shelf offers', () => {
    it.each([
      ['TO_READ', { start: true, panels: false, moves: ['Read'] }],
      ['CURRENTLY_READING', { start: false, panels: true, moves: ['Want to read'] }],
      ['READ', { start: false, panels: false, moves: ['Want to read', 'Reading now'] }],
    ])('for %s', async (shelf, offered) => {
      renderAt(PATH, { BookPage: bookPage({ shelf }) });
      await screen.findByRole('heading', { name: 'Dog Man' });
      const move = screen.getByRole('region', { name: 'Move to' });
      expect({
        start: screen.queryByRole('button', { name: 'Start reading' }) !== null,
        panels:
          screen.queryByRole('region', { name: 'Progress' }) !== null &&
          screen.queryByRole('region', { name: 'Finished?' }) !== null,
        moves: [...move.querySelectorAll('button')].map((b) => b.textContent),
      }).toEqual(offered);
    });
  });

  it('puts what to do next before the description, then the panels in their order', async () => {
    renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING', reads: [read('r-1', '2025-03-01')] }) });
    const stop = await screen.findByRole('button', { name: 'Stop reading it again' });
    const inOrder = [
      stop,
      screen.getByText('A hero with a dog’s head.'),
      ...['Progress', 'Finished?', 'Rating', 'Review', 'Move to', 'Earlier reads', 'Edit dates'].map((name) =>
        screen.getByRole('region', { name }),
      ),
    ];
    const follows = (earlier: Element, later: Element) =>
      Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(inOrder.slice(1).map((later, index) => follows(inOrder[index]!, later))).not.toContain(false);
  });

  describe('the rating and review panels', () => {
    const panel = (name: string) => screen.queryByRole('region', { name });
    const panels = () => ({ rating: panel('Rating') !== null, review: panel('Review') !== null });
    const both = { rating: true, review: true };
    const neither = { rating: false, review: false };
    const columnOf = (name: string) => panel(name)!.closest('.book-column');
    const moveButton = (name: string) => within(panel('Move to')!).getByRole('button', { name });
    const reviewBox = () => screen.getByLabelText(/what did you think/i) as HTMLTextAreaElement;
    const sharesMoveColumn = () => columnOf('Rating') === columnOf('Move to');

    const open = async (entry: Record<string, unknown> = {}, handlers: Parameters<typeof fakeApi>[0] = {}) => {
      const api = renderAt(PATH, {
        BookPage: ({ bookId }: Record<string, unknown>) =>
          bookId === 'b-2' ? bookPage({ id: 'e-2' }, { id: 'b-2', title: 'Cat Kid' }) : bookPage(entry),
        ...handlers,
      });
      await screen.findByRole('heading', { name: 'Dog Man' });
      return { api, user: userEvent.setup() };
    };
    const refresh = (api: ReturnType<typeof renderAt>) =>
      act(() =>
        api.client.query({
          query: BookPageDocument,
          variables: { id: 'p-2', bookId: 'b-1' },
          fetchPolicy: 'network-only',
        }),
      );
    const startHandlers = {
      EntryBeforeMove: bookPage(),
      AddToShelf: reply('addToShelf', { shelf: 'CURRENTLY_READING' }),
      UndoMove: reply('undoMove'),
    };
    const start = async (handlers: Parameters<typeof fakeApi>[0] = startHandlers) => {
      const page = await open({}, handlers);
      await page.user.click(screen.getByRole('button', { name: 'Start reading' }));
      await screen.findByRole('heading', { name: 'Progress' });
      return page;
    };
    const openAgain = async (api: ReturnType<typeof renderAt>) => {
      await act(() => api.router.navigate('/p/p-2/book/b-2'));
      await screen.findByRole('heading', { name: 'Cat Kid' });
      await act(() => api.router.navigate(PATH));
      await screen.findByRole('heading', { name: 'Dog Man' });
    };

    it('are both left out on a “Want to read” book with nothing saved, which is sent nothing', async () => {
      const { api } = await open();
      expect(panels()).toEqual(neither);
      expect(names(api)).toEqual(['BookPage']);
    });

    it.each([
      ['a rating', { rating: 4 }, { rating: true, review: false }],
      ['a review', { review: 'Fun' }, { rating: false, review: true }],
    ])('show only the one for %s on a “Want to read” book', async (_saved, entry, shown) => {
      await open(entry);
      expect(panels()).toEqual(shown);
      expect(columnOf(shown.rating ? 'Rating' : 'Review')).not.toBe(columnOf('Move to'));
    });

    it.each(['CURRENTLY_READING', 'READ'])('are both there on a %s book with nothing saved', async (shelf) => {
      await open({ shelf });
      expect(panels()).toEqual(both);
    });

    it('both appear when the book is started, beside “Move to” and below Progress', async () => {
      await start();
      expect(panels()).toEqual(both);
      expect(columnOf('Progress')).toBe(columnOf('Move to'));
      expect(sharesMoveColumn()).toBe(false);
      expect(columnOf('Move to')!.compareDocumentPosition(columnOf('Rating')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('stay when the start is undone', async () => {
      const { user } = await start();
      await user.click(await screen.findByRole('button', { name: 'Undo' }));
      await screen.findByText(/^Move undone\./);
      expect(panel('Progress')).toBeNull();
      expect(panels()).toEqual(both);
    });

    it('keep a half-typed review when the book is moved back to “Want to read”', async () => {
      const { user } = await open(
        { shelf: 'CURRENTLY_READING' },
        { AddToShelf: reply('addToShelf', { shelf: 'TO_READ' }) },
      );
      const box = reviewBox();
      await user.type(box, 'So far so');
      await user.click(moveButton('Want to read'));
      await screen.findByRole('button', { name: 'Start reading' });
      expect(panels()).toEqual(both);
      expect(reviewBox()).toBe(box);
      expect(box.value).toBe('So far so');
    });

    it('keep the rating panel once its rating is cleared on a “Want to read” book', async () => {
      const { user } = await open({ rating: 4 }, { RateBook: reply('rateBook') });
      await user.click(screen.getByRole('button', { name: 'Clear rating' }));
      await screen.findByText('Rating cleared');
      expect(panels()).toEqual({ rating: true, review: false });
    });

    it('are not shown by a refused move, which leaves “Move to” where it was', async () => {
      const { user } = await open({}, { AddToShelf: failure('Not that book') });
      const column = columnOf('Move to');
      await user.click(screen.getByRole('button', { name: 'Start reading' }));
      await screen.findByRole('alert');
      expect(panels()).toEqual(neither);
      expect(columnOf('Move to')).toBe(column);
    });

    it('appear for a newer answer, leaving “Move to” and its focus and open question as they were', async () => {
      const { api, user } = await open({}, { BookPage: [bookPage(), bookPage({ rating: 3 })] });
      const read = moveButton('Read');
      const column = columnOf('Move to');
      await user.click(read);
      const focused = document.activeElement;
      await refresh(api);
      await screen.findByText('3 out of 5 stars');
      expect(panels()).toEqual({ rating: true, review: false });
      expect(moveButton('Read')).toBe(read);
      expect(columnOf('Move to')).toBe(column);
      expect(sharesMoveColumn()).toBe(false);
      expect(screen.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
      expect(document.activeElement).toBe(focused);
    });

    it('appear on a move to Read without remounting “Move to” or losing focus in it', async () => {
      const { user } = await open({}, { AddToShelf: reply('addToShelf', { shelf: 'READ' }) });
      const buttons = screen.getByRole('group', { name: 'Move to' });
      await user.click(moveButton('Read'));
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await screen.findByRole('region', { name: 'Review' });
      expect(screen.getByRole('group', { name: 'Move to' })).toBe(buttons);
      expect(document.activeElement).toBe(buttons);
      expect(sharesMoveColumn()).toBe(false);
    });

    it('keep the “Move to” button and the focus where they were across a move', async () => {
      const { user } = await open(
        { shelf: 'READ' },
        { AddToShelf: reply('addToShelf', { shelf: 'CURRENTLY_READING' }) },
      );
      const button = moveButton('Want to read');
      const buttons = screen.getByRole('group', { name: 'Move to' });
      await user.click(moveButton('Reading now'));
      await user.click(screen.getByRole('button', { name: 'Move it' }));
      await screen.findByRole('heading', { name: 'Progress' });
      expect(moveButton('Want to read')).toBe(button);
      expect(document.activeElement).toBe(buttons);
    });

    it('are hidden again when the page is opened after a move back with nothing saved', async () => {
      const { api, user } = await start({
        ...startHandlers,
        AddToShelf: [reply('addToShelf', { shelf: 'CURRENTLY_READING' }), reply('addToShelf', { shelf: 'TO_READ' })],
      });
      await user.click(moveButton('Want to read'));
      await screen.findByRole('button', { name: 'Start reading' });
      expect(panels()).toEqual(both);
      await openAgain(api);
      expect(panels()).toEqual(neither);
    });

    it('are back in the first column when a started book’s page is opened again', async () => {
      let shelf = 'TO_READ';
      const { api } = await start({
        ...startHandlers,
        BookPage: ({ bookId }: Record<string, unknown>) =>
          bookId === 'b-2' ? bookPage({ id: 'e-2' }, { id: 'b-2', title: 'Cat Kid' }) : bookPage({ shelf }),
        AddToShelf: () => {
          shelf = 'CURRENTLY_READING';
          return startHandlers.AddToShelf;
        },
      });
      await openAgain(api);
      expect(columnOf('Rating')).toBe(columnOf('Progress'));
      expect(sharesMoveColumn()).toBe(false);
    });
  });

  describe('starting a book', () => {
    const started = reply('addToShelf', { shelf: 'CURRENTLY_READING' });
    const start = async (saved: unknown, entry: Record<string, unknown> = {}) => {
      const api = renderAt(PATH, { BookPage: bookPage(entry), AddToShelf: saved });
      const user = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Start reading' });
      await user.click(button);
      return { api, user, button };
    };
    const progressHeading = () => screen.findByRole('heading', { name: 'Progress' });

    it('moves the book to Reading now', async () => {
      const { api } = await start(started);
      await progressHeading();
      expect(screen.getByText(/On Sam’s shelf:/).textContent).toBe('On Sam’s shelf: Reading now');
      expect(lastCall(api)).toEqual({ profileId: 'p-2', bookId: 'b-1', shelf: 'CURRENTLY_READING', seenRead: null });
    });

    it('takes focus to the Progress heading', async () => {
      await start(started);
      const heading = await progressHeading();
      await waitFor(() => expect(document.activeElement).toBe(heading));
    });

    it('leaves focus with someone who has moved on while it saves', async () => {
      let release: (value: unknown) => void = () => {};
      // A saved review, so that there is a box to move to before the book is started.
      const { user } = await start(() => new Promise((resolve) => (release = resolve)), { review: 'Fun' });
      const box = screen.getByLabelText(/what did you think/i);
      await user.click(box);
      release(started);
      await progressHeading();
      expect(document.activeElement).toBe(box);
    });

    it('does not move focus on a page that opens on a book already being read', async () => {
      renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING' }) });
      await progressHeading();
      expect(document.activeElement).toBe(document.body);
    });

    it('says why below the button when refused, and keeps focus on it', async () => {
      const { button } = await start(failure('Not that book'));
      expect((await screen.findByRole('alert')).textContent).toContain('Not that book');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(button.parentElement!.contains(screen.getByRole('alert'))).toBe(true);
      expect(document.activeElement).toBe(button);
    });

    it('is not disabled while it saves, so it keeps focus', async () => {
      const { button } = await start(() => new Promise(() => {}));
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
    });

    it('does not take focus when the book is started elsewhere after a refusal', async () => {
      const api = renderAt(PATH, {
        BookPage: [bookPage(), bookPage({ shelf: 'CURRENTLY_READING' })],
        AddToShelf: failure('Not that book'),
      });
      const user = userEvent.setup();
      const button = await screen.findByRole('button', { name: 'Start reading' });
      await user.click(button);
      await screen.findByRole('alert');
      button.blur();
      await act(() =>
        api.client.query({
          query: BookPageDocument,
          variables: { id: 'p-2', bookId: 'b-1' },
          fetchPolicy: 'network-only',
        }),
      );
      await progressHeading();
      expect(document.activeElement).toBe(document.body);
    });

    it('sends one move however often it is pressed while it saves', async () => {
      const { api, user, button } = await start(() => new Promise(() => {}));
      await user.click(button);
      expect(names(api)).toEqual(['BookPage', 'EntryBeforeMove', 'AddToShelf']);
    });

    it('closes a finish question that was open', async () => {
      const api = renderAt(PATH, { BookPage: bookPage(), AddToShelf: started });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(within(screen.getByRole('region', { name: 'Move to' })).getByRole('button', { name: 'Read' }));
      await user.click(screen.getByRole('button', { name: 'Start reading' }));
      await progressHeading();
      expect(screen.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
      expect(names(api)).toContain('AddToShelf');
    });
  });

  describe('after “I finished it” with no card', () => {
    it('takes focus to the book’s title', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-02-14' }),
      });
      const user = userEvent.setup();
      await user.type(dayBox('Finish date', await findInPanel('Finished?', 'Finish date')), '2026-02-14');
      await user.click(screen.getByRole('button', { name: 'I finished it' }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Dog Man' })));
    });

    it('takes focus to the title again after a second finish', async () => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-02-14' }),
        AddToShelf: reply('addToShelf', { shelf: 'CURRENTLY_READING' }),
      });
      const user = userEvent.setup();
      const title = await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));
      await waitFor(() => expect(document.activeElement).toBe(title));
      await user.click(screen.getByRole('button', { name: 'Reading now' }));
      await user.click(screen.getByRole('button', { name: 'Move it' }));
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));

      await waitFor(() => expect(document.activeElement).toBe(title));
    });

    it('leaves focus with someone who has moved on while it saved', async () => {
      let release: (value: unknown) => void = () => {};
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: () => new Promise((resolve) => (release = resolve)),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));
      const box = screen.getByLabelText(/what did you think/i);
      await user.click(box);
      await act(async () => release(reply('finishBook', { shelf: 'READ', dateRead: '2026-02-14' })));
      await findInPanel('Edit dates', 'Finish date');
      await screen.findByText('Moved to Read');
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(document.activeElement).toBe(box);
    });
  });

  describe('moving off Reading now', () => {
    it('holds the “Move to” buttons where they were', async () => {
      let top = 500;
      let scrollY = 900;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect);
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (top -= y as number));
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        AddToShelf: () => {
          // The browser scrolls a shortened page up by itself, here by 200 of the 400 that went.
          top = 300;
          scrollY = 700;
          return reply('addToShelf', { shelf: 'TO_READ' });
        },
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      await screen.findByRole('button', { name: 'Start reading' });

      await waitFor(() => expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, -200));
      vi.restoreAllMocks();
    });

    it('keeps a scroll made while the move saved', async () => {
      let top = 500;
      let scrollY = 900;
      const scrollTo = (position: number) => {
        scrollY = position;
        window.dispatchEvent(new Event('scroll'));
      };
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect);
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (top -= y as number));
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        AddToShelf: () => {
          top = 800;
          scrollTo(600);
          // Then 400px go, and the browser's own scroll to 550 must not count as the reader's.
          top = 450;
          scrollTo(550);
          return reply('addToShelf', { shelf: 'TO_READ' });
        },
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      await screen.findByRole('button', { name: 'Start reading' });

      await waitFor(() => expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, -350));
      vi.restoreAllMocks();
    });

    it('keeps the buttons still as the finished-book card goes, and where the reader then scrolls them', async () => {
      let scrollY = 1200;
      let save: (value: unknown) => void = () => {};
      const rowInPage = () => (screen.queryByRole('heading', { name: /^You finished/ }) ? 1700 : 900);
      const rowTop = () => rowInPage() - scrollY;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: rowTop() }) as DOMRect);
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
      vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (scrollY += y as number));
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-12-15' }),
        AddToShelf: () => new Promise((resolve) => (save = resolve)),
      });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));
      await screen.findByRole('heading', { name: /^You finished/ });
      await user.click(screen.getByRole('button', { name: 'Reading now' }));
      await user.click(screen.getByRole('button', { name: 'Move it' }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: /^You finished/ })).toBeNull());
      expect(rowTop()).toBe(500);

      scrollY += 60;
      window.dispatchEvent(new Event('scroll'));
      await act(async () => save(reply('addToShelf', { shelf: 'CURRENTLY_READING' })));
      await screen.findByRole('heading', { name: 'Progress' });

      expect(rowTop()).toBe(440);
      vi.restoreAllMocks();
    });

    it('stops watching the scroll when the page is left while the move saves', async () => {
      const added = vi.spyOn(window, 'addEventListener');
      const removed = vi.spyOn(window, 'removeEventListener');
      renderAt(PATH, { BookPage: bookPage({ shelf: 'CURRENTLY_READING' }), AddToShelf: () => new Promise(() => {}) });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Want to read' }));
      const watcher = added.mock.calls.find(
        ([type, , options]) => type === 'scroll' && typeof options === 'object',
      )![1];
      await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));

      expect(removed).toHaveBeenCalledWith('scroll', watcher);
      vi.restoreAllMocks();
    });
  });

  describe('moving between shelves', () => {
    const openRead = async (entry: Record<string, unknown> = {}) => {
      const api = renderAt(PATH, {
        BookPage: bookPage({ shelf: 'READ', dateRead: '2026-02-14', readCount: 1, ...entry }),
        AddToShelf: reply('addToShelf', { shelf: 'TO_READ' }),
      });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      await user.click(screen.getByRole('button', { name: 'Want to read' }));
      return { api, user };
    };

    it('asks before moving a read book back, naming the finish date that will go', async () => {
      const { api } = await openRead();
      expect(screen.getByText(/finish date, Feb 14, 2026, will be removed/)).toBeTruthy();
      expect(document.activeElement).toBe(question());
      expect(names(api)).not.toContain('AddToShelf');
    });

    const question = () => screen.getByRole('group', { name: /^Move it from Read to Want to read\?/ });

    it('scrolls to the question no further than needed', async () => {
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      await openRead();
      expect(focus.mock.calls[focus.mock.contexts.indexOf(question())]).toEqual([{ preventScroll: true }]);
      await waitFor(() => expect(scroll.mock.contexts).toContain(question()));
      expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest' });
      scroll.mockRestore();
      focus.mockRestore();
    });

    it('only opens and closes the question on a double click', async () => {
      const { api, user } = await openRead();
      const opener = screen.getByRole('button', { name: 'Want to read' });
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.dblClick(opener);
      expect(opener.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull();
      expect(names(api)).not.toContain('AddToShelf');
    });

    it('answers nothing on a second Enter', async () => {
      const { api, user } = await openRead();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      screen.getByRole('button', { name: 'Want to read' }).focus();
      await user.keyboard('{Enter}{Enter}');
      expect(document.activeElement).toBe(question());
      expect(names(api)).not.toContain('AddToShelf');
    });

    it('moves it once confirmed, keeping focus in the panel', async () => {
      const { api, user } = await openRead();
      await user.click(screen.getByRole('button', { name: 'Move it' }));
      await waitFor(() => expect(screen.getByText(/On Sam’s shelf:/).textContent).toBe('On Sam’s shelf: Want to read'));
      expect(lastCall(api)).toEqual({
        profileId: 'p-2',
        bookId: 'b-1',
        shelf: 'TO_READ',
        seenRead: { id: 'r-1', dateStarted: null, dateRead: '2026-02-14' },
      });
      expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Move to' }));
    });

    it('leaves the book on Read on cancel, with focus back on the button', async () => {
      const { api, user } = await openRead();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('button', { name: 'Move it' })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Want to read' }));
      expect(names(api)).not.toContain('AddToShelf');
    });
  });

  describe('moving a book to Read', () => {
    const movedTo = (dateRead: string | null) => ({
      data: {
        addToShelf: {
          __typename: 'ShelfEntry',
          id: 'e-1',
          shelf: 'READ',
          rating: null,
          dateStarted: null,
          dateRead,
          readCount: 1,
          currentPage: null,
          currentPercent: null,
          reads: [read('r-1', dateRead)],
        },
      },
    });
    const open = async (entry: Record<string, unknown> = {}) => {
      const api = renderAt(PATH, { BookPage: bookPage(entry), AddToShelf: movedTo(null) });
      const user = userEvent.setup();
      await screen.findByRole('heading', { name: 'Dog Man' });
      const move = within(screen.getByRole('region', { name: 'Move to' }));
      await user.click(move.getByRole('button', { name: 'Read' }));
      return { api, user, move };
    };

    it('asks when it was finished, and shows Read with no date after “A while ago”', async () => {
      const { api, user } = await open();
      expect(names(api)).not.toContain('AddToShelf');
      await user.click(screen.getByRole('button', { name: 'A while ago' }));
      await waitFor(() => expect(screen.getByText(/On Sam’s shelf:/).textContent).toBe('On Sam’s shelf: Read'));
      expect(lastCall(api)).toEqual({
        profileId: 'p-2',
        bookId: 'b-1',
        shelf: 'READ',
        dateUnknown: true,
        seenRead: null,
      });
      expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Move to' }));
    });

    describe('when the move is refused', () => {
      const refuse = async (...laterReplies: unknown[]) => {
        renderAt(PATH, { BookPage: bookPage(), AddToShelf: [failure('Not that day'), ...laterReplies] });
        const user = userEvent.setup();
        await screen.findByRole('heading', { name: 'Dog Man' });
        const move = screen.getByRole('region', { name: 'Move to' });
        await user.click(within(move).getByRole('button', { name: 'Read' }));
        await user.click(screen.getByRole('button', { name: 'Just now' }));
        await screen.findByRole('alert');
        return { user, move };
      };

      it('says why inside the “Move to” panel, and nowhere else', async () => {
        const { move } = await refuse();
        expect(within(move).getByRole('alert').textContent).toContain('Not that day');
        expect(screen.getAllByRole('alert')).toHaveLength(1);
      });

      it('keeps focus in the panel', async () => {
        const { move } = await refuse();
        expect(move.contains(document.activeElement)).toBe(true);
      });

      it('drops the message when the question is asked again', async () => {
        const { user, move } = await refuse();
        await user.click(within(move).getByRole('button', { name: 'Read' }));
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('drops the message when another move starts', async () => {
        renderAt(PATH, {
          BookPage: bookPage({ shelf: 'READ' }),
          AddToShelf: [failure('Not that shelf'), () => new Promise(() => {})],
        });
        const user = userEvent.setup();
        await user.click(await screen.findByRole('button', { name: 'Reading now' }));
        await user.click(screen.getByRole('button', { name: 'Move it' }));
        await screen.findByRole('alert');
        await user.click(screen.getByRole('button', { name: 'Want to read' }));
        expect(screen.queryByRole('alert')).toBeNull();
      });
    });

    it('changes nothing on cancel, with focus back on the button', async () => {
      const { api, user, move } = await open();
      await user.click(move.getByRole('button', { name: 'Cancel' }));
      expect(move.queryByRole('group', { name: 'When did you finish it?' })).toBeNull();
      expect(document.activeElement).toBe(move.getByRole('button', { name: 'Read' }));
      expect(names(api)).not.toContain('AddToShelf');
    });

    it('asks even for a book that has a finish date from before', async () => {
      const { api } = await open({ dateRead: '2004-06-01' });
      expect(screen.getByRole('group', { name: 'When did you finish it?' })).toBeTruthy();
      expect(names(api)).not.toContain('AddToShelf');
    });
  });

  describe('the finish date of a read book', () => {
    const open = async (dateRead: string | null, saved: unknown) => {
      const api = renderAt(PATH, { BookPage: bookPage({ shelf: 'READ', dateRead }), SetReadDates: saved });
      const user = userEvent.setup();
      const input = await openDayBox(user, 'Finish date', await findInPanel('Edit dates', 'Finish date'));
      const save = screen.getByRole('button', { name: 'Save dates' }) as HTMLButtonElement;
      return { api, user, input, save };
    };
    const savedAs = (dateRead: string | null) => reply('setReadDates', { shelf: 'READ', dateRead });

    it('can be added', async () => {
      const { api, user, input, save } = await open(null, savedAs('2004-06-01'));
      expect(screen.queryByRole('button', { name: 'I don’t remember' })).toBeNull();
      await user.type(input, '2004-06-01');
      await user.click(save);
      expect(await screen.findByText(/Finished Jun 1, 2004/)).toBeTruthy();
      expect(lastCall(api)).toEqual({ readId: 'r-1', dateRead: '2004-06-01' });
      expect(datesStatus().textContent).toBe('Finish date saved');
      expect(document.activeElement).toBe(input);
    });

    it('can be changed, and is offered for saving only once it differs', async () => {
      const { user, input, save } = await open('2026-02-14', savedAs('2004-06-01'));
      expect(input.value).toBe('2026-02-14');
      expect(save.getAttribute('aria-disabled')).toBe('true');
      await user.clear(input);
      await user.type(input, '2004-06-01');
      await user.click(save);
      expect(await screen.findByText(/Finished Jun 1, 2004/)).toBeTruthy();
    });

    it('can be cleared', async () => {
      const { api, user } = await open('2026-02-14', savedAs(null));
      await user.click(screen.getByRole('button', { name: 'I don’t remember' }));
      await user.click(screen.getByRole('button', { name: 'Clear it' }));
      await waitFor(() => expect(screen.queryByText(/Finished Feb/)).toBeNull());
      expect(lastCall(api)).toEqual({ readId: 'r-1', dateRead: null });
      expect(yearBox('Finish date').value).toBe('');
      expect(datesStatus().textContent).toBe('Finish date cleared');
    });

    const refusal = failure('A book cannot be finished on a day that has not happened yet');
    const refuseFutureDate = async (saved: unknown = refusal) => {
      const page = await open(null, saved);
      await page.user.type(page.input, '2999-01-01');
      await page.user.click(page.save);
      await screen.findByRole('alert');
      return page;
    };

    it('keeps what was typed when the API refuses it', async () => {
      const { input } = await refuseFutureDate();
      expect(input.value).toBe('2999-01-01');
    });

    it('says why it was refused inside its own panel, and nowhere else', async () => {
      await refuseFutureDate();
      const panel = within(screen.getByRole('region', { name: 'Edit dates' }));
      expect(panel.getByRole('alert').textContent).toContain('has not happened yet');
      expect(screen.getAllByRole('alert')).toHaveLength(1);
    });

    it('takes focus to the field when a future date is refused', async () => {
      const { input } = await refuseFutureDate();
      expect(document.activeElement).toBe(input);
    });

    it('drops the refusal on the next try', async () => {
      const { user, input, save } = await refuseFutureDate([refusal, savedAs('2004-06-01')]);
      await user.clear(input);
      await user.type(input, '2004-06-01');
      await user.click(save);
      await screen.findByText(/Finished Jun 1, 2004/);
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });

  it('drops the reader’s cached goals when a finish date changes', async () => {
    const api = fakeApi({
      BookPage: bookPage({ shelf: 'READ', dateRead: '2026-02-14' }),
      SetReadDates: reply('setReadDates', { shelf: 'READ', dateRead: null }),
    });
    const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
    const goal = gql`
      query CachedGoal($id: ID!, $year: Int) {
        profile(id: $id) {
          id
          goal(year: $year) {
            booksRead
          }
        }
      }
    `;
    for (const year of [undefined, 2025]) {
      const profile = { __typename: 'Profile', id: 'p-2', goal: { __typename: 'ReadingGoal', booksRead: 1 } };
      client.writeQuery({ query: goal, variables: { id: 'p-2', year }, data: { profile } });
    }
    const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [PATH] });
    render(
      <ApolloProvider client={client}>
        <ParentSessionProvider session={createParentSession()}>
          <RouterProvider router={router} />
        </ParentSessionProvider>
      </ApolloProvider>,
    );

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'I don’t remember' }));
    await user.click(screen.getByRole('button', { name: 'Clear it' }));
    await screen.findByText('Finish date cleared');
    const cachedProfile = client.cache.extract() as Record<string, Record<string, unknown>>;
    expect(Object.keys(cachedProfile['Profile:p-2']!).filter((field) => field.startsWith('goal'))).toEqual([]);
  });

  describe('the start date', () => {
    const reading = (dateStarted: string | null) => bookPage({ shelf: 'CURRENTLY_READING', dateStarted });
    const read = (dateStarted: string | null, dateRead: string | null) =>
      bookPage({ shelf: 'READ', dateStarted, dateRead });
    // A read book's dates are those of its one read, so they are saved to it.
    const savedAs = (over: Record<string, unknown>) =>
      reply(over.shelf === 'READ' ? 'setReadDates' : 'setReadingDates', { shelf: 'CURRENTLY_READING', ...over });
    const open = async (page: unknown, saved: unknown = savedAs({})) => {
      const api = renderAt(PATH, { BookPage: page, SetReadingDates: saved, SetReadDates: saved });
      const user = userEvent.setup();
      const started = dayBox('Start date', await findInPanel('Edit dates', 'Start date'));
      const save = screen.getByRole('button', { name: /^Save dates?$/ });
      const forgetStart = () =>
        within(screen.getByRole('group', { name: 'Start date' })).getByRole('button', { name: 'I don’t remember' });
      return { api, user, started, save, forgetStart };
    };
    const summary = () => screen.getByText(/On Sam’s shelf:/).textContent;
    const retype = async (user: ReturnType<typeof userEvent.setup>, input: HTMLInputElement, date: string) => {
      await user.clear(input);
      await user.type(input, date);
    };

    it('shows under the title on a book being read, where the finish date is not offered', async () => {
      const { started } = await open(reading('2026-02-01'));
      expect(summary()).toBe('On Sam’s shelf: Reading now · Started Feb 1, 2026');
      expect(started.value).toBe('2026-02-01');
      expect(within(region('Edit dates')).queryByRole('group', { name: 'Finish date' })).toBeNull();
    });

    it('shows beside the finish date on a read book', async () => {
      await open(read('2026-02-01', '2026-02-14'));
      expect(summary()).toBe('On Sam’s shelf: Read · Started Feb 1, 2026 · Finished Feb 14, 2026');
    });

    it('is not shown or offered on a book on Want to read', async () => {
      renderAt(PATH, { BookPage: bookPage({ dateStarted: '2026-02-01' }) });
      await screen.findByRole('heading', { name: 'Dog Man' });
      expect(summary()).toBe('On Sam’s shelf: Want to read');
      expect(screen.queryByRole('region', { name: 'Edit dates' })).toBeNull();
    });

    it('shows as soon as a book is started', async () => {
      const moved = {
        __typename: 'ShelfEntry',
        id: 'e-1',
        shelf: 'CURRENTLY_READING',
        rating: null,
        readCount: 0,
        currentPage: null,
        currentPercent: null,
        reads: [],
      };
      renderAt(PATH, {
        BookPage: bookPage(),
        AddToShelf: { data: { addToShelf: { ...moved, dateStarted: '2026-02-01', dateRead: null } } },
      });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Start reading' }));
      expect(await screen.findByText(/Started Feb 1, 2026/)).toBeTruthy();
    });

    it('can be added, sending no other date', async () => {
      const { api, user, started, save } = await open(reading(null), savedAs({ dateStarted: '2026-02-01' }));
      await user.type(started, '2026-02-01');
      await user.click(save);
      expect(await screen.findByText(/Started Feb 1, 2026/)).toBeTruthy();
      expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', dateStarted: '2026-02-01' });
      expect(datesStatus().textContent).toBe('Start date saved');
    });

    it('is sent alone when the finish date is unchanged', async () => {
      const { api, user, started, save } = await open(
        read('2026-02-01', '2026-02-14'),
        savedAs({ shelf: 'READ', dateStarted: '2026-02-03', dateRead: '2026-02-14' }),
      );
      await retype(user, started, '2026-02-03');
      await user.click(save);
      await screen.findByText(/Started Feb 3, 2026/);
      expect(lastCall(api)).toEqual({ readId: 'r-1', dateStarted: '2026-02-03' });
    });

    it('is sent together with the finish date when both changed', async () => {
      const { api, user, started, save } = await open(
        read('2026-02-01', '2026-02-14'),
        savedAs({ shelf: 'READ', dateStarted: '2026-03-01', dateRead: '2026-03-09' }),
      );
      await retype(user, started, '2026-03-01');
      await retype(user, dayBox('Finish date'), '2026-03-09');
      await user.click(save);
      await screen.findByText(/Started Mar 1, 2026 · Finished Mar 9, 2026/);
      expect(lastCall(api)).toEqual({ readId: 'r-1', dateStarted: '2026-03-01', dateRead: '2026-03-09' });
      expect(datesStatus().textContent).toBe('Dates saved');
    });

    it('can be cleared, leaving the finish date alone', async () => {
      const { api, user, forgetStart } = await open(
        read('2026-02-01', '2026-02-14'),
        savedAs({ shelf: 'READ', dateStarted: null, dateRead: '2026-02-14' }),
      );
      await user.click(forgetStart());
      await user.click(screen.getByRole('button', { name: 'Clear it' }));
      await waitFor(() => expect(summary()).toBe('On Sam’s shelf: Read · Finished Feb 14, 2026'));
      expect(lastCall(api)).toEqual({ readId: 'r-1', dateStarted: null });
      expect(yearBox('Start date').value).toBe('');
      expect(datesStatus().textContent).toBe('Start date cleared');
      expect(document.activeElement).toBe(yearBox('Start date'));
    });

    it('keeps a date typed but not saved when the other one is cleared', async () => {
      const { user, forgetStart } = await open(
        read('2026-02-01', '2026-02-14'),
        savedAs({ shelf: 'READ', dateStarted: null, dateRead: '2026-02-14' }),
      );
      const finished = dayBox('Finish date');
      await retype(user, finished, '2026-02-20');
      await user.click(forgetStart());
      await user.click(screen.getByRole('button', { name: 'Clear it' }));
      await screen.findByText('Start date cleared');
      expect(finished.value).toBe('2026-02-20');
    });

    it('is not sent from a box that was emptied', async () => {
      const { api, user, started, save } = await open(reading('2026-02-01'));
      await user.clear(started);
      await user.click(save);
      expect(names(api)).toEqual(['BookPage']);
    });

    it('comes back to a box that was emptied, once the other date is saved', async () => {
      const { user, started, save } = await open(
        read('2026-02-01', '2026-02-14'),
        savedAs({ shelf: 'READ', dateStarted: '2026-02-01', dateRead: '2026-02-20' }),
      );
      await user.clear(started);
      await retype(user, dayBox('Finish date'), '2026-02-20');
      await user.click(save);
      await screen.findByText('Finish date saved');
      expect(started.value).toBe('2026-02-01');
    });

    it('is not cleared by a press while another save runs', async () => {
      const { api, user, started, save, forgetStart } = await open(reading('2026-02-01'), () => new Promise(() => {}));
      await retype(user, started, '2026-02-03');
      await user.click(save);
      await user.click(forgetStart());
      expect(names(api)).toEqual(['BookPage', 'SetReadingDates']);
      expect(document.activeElement).toBe(forgetStart());
    });

    // Safari leaves focus where it was when a button is clicked.
    describe('asking before a date is cleared', () => {
      const STARTED = 'Clear the date started, Feb 1, 2026?';
      const question = () => screen.queryByRole('group', { name: /^Clear the date/ });
      const answer = (name: string) => screen.getByRole('button', { name });
      const cleared = savedAs({ shelf: 'READ', dateStarted: null, dateRead: '2026-02-14' });
      const ask = async (saved: unknown = cleared) => {
        const page = await open(read('2026-02-01', '2026-02-14'), saved);
        await page.user.click(page.forgetStart());
        return page;
      };

      it('names the date and takes focus, sending nothing yet', async () => {
        const { api, forgetStart } = await ask();
        expect(document.activeElement).toBe(screen.getByRole('group', { name: STARTED }));
        expect(forgetStart().getAttribute('aria-expanded')).toBe('true');
        expect(names(api)).toEqual(['BookPage']);
      });

      it('returns to the button on “Keep it”', async () => {
        const { api, user, forgetStart } = await ask();
        await user.click(answer('Keep it'));
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(forgetStart());
        expect(names(api)).toEqual(['BookPage']);
      });

      it('clears on “Clear it” and moves to the box', async () => {
        const { api, user } = await ask();
        await user.click(answer('Clear it'));
        await screen.findByText('Start date cleared');
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(yearBox('Start date'));
        expect(lastCall(api)).toEqual({ readId: 'r-1', dateStarted: null });
      });

      it('sends one request when “Clear it” is pressed twice', async () => {
        const { api, user } = await ask(() => new Promise(() => {}));
        await user.dblClick(answer('Clear it'));
        expect(names(api)).toEqual(['BookPage', 'SetReadDates']);
      });

      it('shows a refusal by the form, keeping the question and the focus', async () => {
        const { user, started } = await ask(failure('Not that one'));
        await user.click(answer('Clear it'));
        expect((await screen.findByRole('alert')).textContent).toContain('Not that one');
        expect(document.activeElement).toBe(answer('Clear it'));
        expect(started.value).toBe('2026-02-01');
      });

      it('drops the refusal on “Keep it”', async () => {
        const { user } = await ask(failure('Not that one'));
        await user.click(answer('Clear it'));
        await screen.findByRole('alert');
        await user.click(answer('Keep it'));
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('closes on a second press of the button, sending nothing', async () => {
        const { api, user, forgetStart } = await ask();
        await user.click(forgetStart());
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(forgetStart());
        expect(names(api)).toEqual(['BookPage']);
      });

      it('sends nothing on a double press', async () => {
        const { api, user, forgetStart } = await open(read('2026-02-01', '2026-02-14'), cleared);
        await user.dblClick(forgetStart());
        expect(names(api)).toEqual(['BookPage']);
      });

      it('is not answered by a second Enter', async () => {
        const { api, user, forgetStart } = await open(read('2026-02-01', '2026-02-14'), cleared);
        forgetStart().focus();
        await user.keyboard('{Enter}{Enter}');
        expect(question()).not.toBeNull();
        expect(names(api)).toEqual(['BookPage']);
      });

      it('asks about the other date when its button is pressed instead', async () => {
        const { user } = await ask();
        const finished = within(screen.getByRole('group', { name: 'Finish date' }));
        await user.click(finished.getByRole('button', { name: 'I don’t remember' }));
        expect(document.activeElement).toBe(
          screen.getByRole('group', { name: 'Clear the date finished, Feb 14, 2026?' }),
        );
        expect(screen.queryByRole('group', { name: STARTED })).toBeNull();
      });

      it('closes when the reader types a date', async () => {
        const { user, started } = await ask();
        await retype(user, started, '2026-02-03');
        expect(question()).toBeNull();
      });

      it('closes when the date changes elsewhere, and returns to the button', async () => {
        const api = renderAt(PATH, {
          BookPage: [read('2026-02-01', '2026-02-14'), read('2026-02-05', '2026-02-14')],
        });
        const user = userEvent.setup();
        const group = within(await screen.findByRole('group', { name: 'Start date' }));
        await user.click(group.getByRole('button', { name: 'I don’t remember' }));
        await act(() =>
          api.client.query({
            query: BookPageDocument,
            variables: { id: 'p-2', bookId: 'b-1' },
            fetchPolicy: 'network-only',
          }),
        );
        await waitFor(() => expect(question()).toBeNull());
        expect(document.activeElement).toBe(group.getByRole('button', { name: 'I don’t remember' }));
      });

      it('does not ask when a date is added or changed', async () => {
        const { api, user, started, save } = await open(reading('2026-02-01'), savedAs({ dateStarted: '2026-02-03' }));
        await retype(user, started, '2026-02-03');
        await user.click(save);
        await screen.findByText('Start date saved');
        expect(question()).toBeNull();
        expect(lastCall(api)).toEqual({ shelfEntryId: 'e-1', dateStarted: '2026-02-03' });
      });
    });

    it('takes focus to “Save date” when the click does not', async () => {
      const { started } = await open(reading('2026-02-01'), () => new Promise(() => {}));
      fireEvent.change(started, { target: { value: '2026-02-03' } });
      const button = screen.getByRole('button', { name: 'Save date' });
      fireEvent.click(button, { detail: 1 });
      expect(document.activeElement).toBe(button);
    });

    it('forgets what was typed in a finish box once the book leaves Read', async () => {
      const moved = {
        __typename: 'ShelfEntry',
        id: 'e-1',
        shelf: 'CURRENTLY_READING',
        rating: null,
        readCount: 0,
        currentPage: null,
        currentPercent: null,
        reads: [],
      };
      renderAt(PATH, {
        BookPage: read(null, '2026-02-14'),
        AddToShelf: { data: { addToShelf: { ...moved, dateStarted: null, dateRead: null } } },
        FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-02-14' }),
      });
      const user = userEvent.setup();
      await retype(user, dayBox('Finish date', await findInPanel('Edit dates', 'Finish date')), '2026-02-20');
      await user.click(screen.getByRole('button', { name: 'Reading now' }));
      await user.click(screen.getByRole('button', { name: 'Move it' }));
      await user.click(await screen.findByRole('button', { name: 'I finished it' }));
      expect(dayBox('Finish date', await findInPanel('Edit dates', 'Finish date')).value).toBe('2026-02-14');
    });

    const refusal = failure('This book was finished on Feb 14, 2026, so it cannot be started after that');
    const refused = async (saved: unknown = refusal) => {
      const page = await open(read('2026-02-01', '2026-02-14'), saved);
      await retype(page.user, page.started, '2026-03-01');
      await page.user.click(page.save);
      return page;
    };

    it('says why a save was refused and keeps what was typed, with focus on the button', async () => {
      const { started, save } = await refused();
      expect((await screen.findByRole('alert')).textContent).toContain('finished on Feb 14, 2026');
      expect(started.value).toBe('2026-03-01');
      expect(document.activeElement).toBe(save);
    });

    it.each([
      ['saves', savedAs({ shelf: 'READ', dateStarted: '2026-02-01' }), 'status'],
      ['is refused', refusal, 'alert'],
    ])('leaves focus with someone who has moved on while it %s', async (_name, answer, role) => {
      let release: (value: unknown) => void = () => {};
      await refused(() => new Promise((resolve) => (release = resolve)));
      const review = screen.getByLabelText(/what did you think/i);
      review.focus();
      await act(async () => release(answer));
      await waitFor(() =>
        expect(within(screen.getByRole('region', { name: 'Edit dates' })).getByRole(role).textContent).not.toBe(''),
      );
      expect(document.activeElement).toBe(review);
    });

    it('keeps focus in the box when it is saved with the Enter key', async () => {
      const { user, started } = await open(reading(null), savedAs({ dateStarted: '2026-02-01' }));
      await user.type(started, '2026-02-01{Enter}');
      await screen.findByText('Start date saved');
      expect(document.activeElement).toBe(started);
    });

    it('keeps what is typed while a save is running', async () => {
      let release: (value: unknown) => void = () => {};
      const { user, started, save } = await open(reading(null), () => new Promise((resolve) => (release = resolve)));
      await user.type(started, '2026-02-01');
      await user.click(save);
      await retype(user, started, '2026-02-05');
      await act(async () => release(savedAs({ dateStarted: '2026-02-01' })));
      await screen.findByText(/Started Feb 1, 2026/);
      expect(started.value).toBe('2026-02-05');
    });

    it('is sent once however often Save is pressed while it runs', async () => {
      const { api, user, started, save } = await open(reading(null), () => new Promise(() => {}));
      await user.type(started, '2026-02-01');
      await user.click(save);
      await user.click(save);
      await user.type(started, '{Enter}');
      expect(names(api)).toEqual(['BookPage', 'SetReadingDates']);
    });

    it('holds the Save button where it was when the line above grows', async () => {
      let top = 500;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top }) as DOMRect);
      const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (top -= y as number));
      const { user, started, save } = await open(reading(null), () => {
        top = 524;
        return savedAs({ dateStarted: '2026-02-01' });
      });
      await user.type(started, '2026-02-01');
      await user.click(save);
      await waitFor(() => expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 24));
      vi.restoreAllMocks();
    });

    it('keeps the reader’s cached goals when only it changes', async () => {
      const api = renderAt(PATH, { BookPage: read(null, '2026-02-14'), SetReadDates: savedAs({ shelf: 'READ' }) });
      const user = userEvent.setup();
      const started = await openDayBox(user, 'Start date', await findInPanel('Edit dates', 'Start date'));
      const query = gql`
        query CachedGoal($id: ID!) {
          profile(id: $id) {
            id
            goal {
              booksRead
            }
          }
        }
      `;
      const profile = { __typename: 'Profile', id: 'p-2', goal: { __typename: 'ReadingGoal', booksRead: 1 } };
      api.client.writeQuery({ query, variables: { id: 'p-2' }, data: { profile } });
      await user.type(started, '2026-02-01');
      await user.click(screen.getByRole('button', { name: 'Save dates' }));
      await screen.findByText('Start date saved');
      expect(api.client.readQuery({ query, variables: { id: 'p-2' } })).not.toBeNull();
    });
  });

  describe('a finish date refused from “I finished it”', () => {
    const refusal = failure('This book was started on Feb 1, 2026, so it cannot be finished before that');
    const press = async (saved: unknown) => {
      renderAt(PATH, {
        BookPage: bookPage({ shelf: 'CURRENTLY_READING', dateStarted: '2026-02-01' }),
        FinishBook: saved,
      });
      const user = userEvent.setup();
      const date = dayBox('Finish date', await findInPanel('Finished?', 'Finish date'));
      await user.type(date, '2026-01-01');
      await user.click(screen.getByRole('button', { name: 'I finished it' }));
    };

    it('keeps focus on its button', async () => {
      await press(refusal);
      await screen.findByRole('alert');
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'I finished it' }));
    });

    it('leaves focus with someone who has moved on while it saved', async () => {
      let release: (value: unknown) => void = () => {};
      await press(() => new Promise((resolve) => (release = resolve)));
      const review = screen.getByLabelText(/what did you think/i);
      review.focus();
      await act(async () => release(refusal));
      await screen.findByRole('alert');
      expect(document.activeElement).toBe(review);
    });
  });

  it('goes from the shelves to the book and back with the change showing', async () => {
    const shelfEntry = (over: Record<string, unknown>) => ({
      __typename: 'ShelfEntry',
      id: 'e-1',
      shelf: 'TO_READ',
      rating: null,
      dateRead: null,
      readCount: 0,
      currentPage: null,
      currentPercent: null,
      book: {
        __typename: 'Book',
        id: 'b-1',
        title: 'Dog Man',
        authors: ['Dav Pilkey'],
        pages: 240,
        coverUrl: null,
        seriesName: null,
        seriesPosition: null,
      },
      ...over,
    });
    const profile = (shelf: unknown[]) => ({
      data: {
        family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
        profile: { __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: null, color: null, goal: null, shelf },
      },
    });
    renderAt('/p/p-2', {
      ProfilePage: [
        profile([shelfEntry({ shelf: 'CURRENTLY_READING' })]),
        profile([shelfEntry({ shelf: 'READ', dateRead: '2026-11-10', rating: 5 })]),
      ],
      BookPage: bookPage({ shelf: 'CURRENTLY_READING' }),
      FinishBook: reply('finishBook', { shelf: 'READ', dateRead: '2026-11-10' }),
    });
    const user = userEvent.setup();
    await screen.findByText('Reading now (1)');
    await user.click(screen.getByRole('link', { name: 'Dog Man' }));
    await user.click(await screen.findByRole('button', { name: 'I finished it' }));
    await screen.findByText(/Finished Nov 10, 2026/);
    await user.click(screen.getByRole('link', { name: 'Back to the shelves' }));
    expect(await screen.findByText('Read (1)')).toBeTruthy();
    expect(screen.getByText('Reading now (0)')).toBeTruthy();
  });
});
