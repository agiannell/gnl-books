import { ApolloProvider } from '@apollo/client/react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { UNREACHABLE } from '../src/errors.ts';
import ProfilePage from '../src/ProfilePage.tsx';
import { ProfilePageDocument } from '../src/queries.generated.ts';
import { fakeApi } from './fakeApi.ts';

const reader = (id: string, name: string) => ({ __typename: 'Profile', id, name, emoji: null, color: null });
const READERS = [reader('p-1', 'Pat'), reader('p-2', 'Sam'), reader('p-3', 'Jo')];

const read = (profileId: string, bookId: string, title = `Title ${bookId}`, authors = ['Ann Lee']) => ({
  __typename: 'CurrentRead',
  profileId,
  book: { __typename: 'Book', id: bookId, title, authors, coverUrl: null },
});

const currentReads = (...reads: ReturnType<typeof read>[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', profiles: READERS, currentReads: reads } },
});

const shelved = (bookId: string, shelf: string) => ({
  __typename: 'ShelfEntry',
  id: `entry-${bookId}`,
  shelf,
  rating: null,
  dateAdded: '2026-01-01',
  dateRead: null,
  readCount: 0,
  currentPage: null,
  currentPercent: null,
  book: {
    __typename: 'Book',
    id: bookId,
    title: `Title ${bookId}`,
    authors: ['Ann Lee'],
    pages: null,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
  },
});

const page = (...shelf: ReturnType<typeof shelved>[]) => ({
  data: {
    family: { __typename: 'Family', id: 'f-1', today: '2026-12-15' },
    profile: { ...reader('p-2', 'Sam'), goal: null, shelf },
  },
});

const added = {
  data: {
    addToShelf: {
      __typename: 'ShelfEntry',
      id: 'entry-b-1',
      shelf: 'TO_READ',
      rating: null,
      review: null,
      dateStarted: null,
      dateAdded: '2026-12-15',
      dateRead: null,
      readCount: 0,
      reads: [],
      currentPage: null,
      currentPercent: null,
      book: {
        ...shelved('b-1', 'TO_READ').book,
        sourceId: 's-1',
        subtitle: null,
        releaseYear: null,
        description: null,
      },
    },
  },
};

const offline = () => {
  throw new TypeError('Failed to fetch');
};

const renderPage = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ProfilePage: page(), CurrentReads: currentReads(read('p-1', 'b-1')), ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  render(
    <MemoryRouter initialEntries={['/p/p-2']}>
      <ApolloProvider client={client}>
        <Routes>
          <Route path="/p/:profileId" element={<ProfilePage />} />
        </Routes>
      </ApolloProvider>
    </MemoryRouter>,
  );
  return { ...api, client };
};

const section = async () => within(await screen.findByRole('region', { name: 'Your family is reading' }));
const rows = async () => (await section()).getAllByRole('listitem');
const press = async () => userEvent.click((await section()).getByRole('button', { name: 'Want to read' }));
const operations = (api: ReturnType<typeof fakeApi>) => api.calls.map((call) => call.operationName);

describe('what the family is reading, on a reader’s page', () => {
  it('lists each book once, naming the others reading it in the family’s order', async () => {
    renderPage({ CurrentReads: currentReads(read('p-3', 'b-1'), read('p-1', 'b-1'), read('p-1', 'b-2')) });

    const [both, one] = await rows();
    expect(both!.textContent).toContain('Title b-1');
    expect(both!.textContent).toContain('by Ann Lee');
    expect(both!.textContent).toContain('Pat and Jo are reading this');
    expect(one!.textContent).toContain('Pat is reading this');
    expect(await rows()).toHaveLength(2);
  });

  it('leaves out the author line for a book with no authors', async () => {
    renderPage({ CurrentReads: currentReads(read('p-1', 'b-1', 'Holes', [])) });

    const [row] = await rows();
    expect(row!.textContent).not.toContain('by ');
  });

  it('leaves out a book only this reader has going', async () => {
    renderPage({ CurrentReads: currentReads(read('p-2', 'b-2'), read('p-1', 'b-1')) });

    expect(await rows()).toHaveLength(1);
    expect((await section()).queryByText('Title b-2')).toBeNull();
  });

  it.each([
    ['nobody else is reading', currentReads(read('p-2', 'b-2'))],
    ['the books could not be loaded', offline],
  ])('is absent when %s', async (_case, reply) => {
    const api = renderPage({ CurrentReads: reply });

    await screen.findByRole('heading', { name: 'Sam', level: 1 });
    await vi.waitFor(() => expect(operations(api)).toContain('CurrentReads'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('region', { name: 'Your family is reading' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['TO_READ', 'On your Want to read shelf'],
    ['CURRENTLY_READING', 'On your Reading now shelf'],
    ['READ', 'On your Read shelf'],
  ])('says a book on the %s shelf is there, with no button', async (shelf, words) => {
    renderPage({ ProfilePage: page(shelved('b-1', shelf)) });

    expect((await section()).getByText(words)).toBeTruthy();
    expect((await section()).queryByRole('button')).toBeNull();
  });

  it('puts the book on Want to read, shows it on the shelf above and keeps the focus on the row', async () => {
    const api = renderPage({ ProfilePage: [page(), page(), page(shelved('b-1', 'TO_READ'))], AddToShelf: added });

    await press();

    expect(await (await section()).findByText('On your Want to read shelf')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Want to read (1)' })).toBeTruthy();
    const [row] = await rows();
    expect(row!.contains(document.activeElement)).toBe(true);
    expect(api.variables[operations(api).indexOf('AddToShelf')]).toEqual({
      profileId: 'p-2',
      bookId: 'b-1',
      shelf: 'TO_READ',
      seenRead: null,
    });
  });

  it('does not move a book shelved since the page loaded', async () => {
    const api = renderPage({ ProfilePage: [page(), page(shelved('b-1', 'CURRENTLY_READING'))] });

    await press();

    expect(await (await section()).findByText('On your Reading now shelf')).toBeTruthy();
    expect(operations(api)).not.toContain('AddToShelf');
  });

  it('keeps the focus on the button while adding, and adds once however often it is pressed', async () => {
    const api = renderPage({ AddToShelf: () => new Promise(() => {}) });

    await press();
    const button = await (await section()).findByRole('button', { name: 'Adding…' });
    await userEvent.click(button);

    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    expect(operations(api).filter((name) => name === 'AddToShelf')).toHaveLength(1);
  });

  it('says why in the pressed row when the book is refused, and offers it again', async () => {
    renderPage({
      CurrentReads: currentReads(read('p-1', 'b-1'), read('p-1', 'b-2')),
      AddToShelf: { errors: [{ message: 'Profile or book not found', extensions: { code: 'NOT_FOUND' } }] },
    });

    const [first, second] = await rows();
    await userEvent.click(within(first!).getByRole('button'));

    expect((await within(first!).findByRole('alert')).textContent).toContain('Profile or book not found');
    expect(within(second!).queryByRole('alert')).toBeNull();
    expect(within(first!).getByRole('button', { name: 'Want to read' })).toBeTruthy();
  });

  const refused = { errors: [{ message: 'Profile or book not found', extensions: { code: 'NOT_FOUND' } }] };

  // There is no layout here, so a rule stands in for where `margin-top: auto` puts the foot.
  async function pressAndBeRefused() {
    const stylesheet = document.head.appendChild(document.createElement('style'));
    stylesheet.textContent = '.tile-foot { margin-top: 37px; }';
    onTestFinished(() => stylesheet.remove());
    renderPage({ AddToShelf: refused });
    const button = await (await section()).findByRole('button', { name: 'Want to read' });
    await userEvent.click(button);
    await (await section()).findByRole('alert');
    return { button, foot: button.closest<HTMLElement>('.tile-foot')! };
  }

  function resizeTo(width: number) {
    vi.stubGlobal('innerWidth', width);
    onTestFinished(() => void vi.unstubAllGlobals());
    window.dispatchEvent(new Event('resize'));
  }

  it('keeps the focus on the button when the book is refused', async () => {
    const { button } = await pressAndBeRefused();

    expect(document.activeElement).toBe(button);
  });

  it('fixes the foot of the tile where it was when the button was pressed', async () => {
    const { foot } = await pressAndBeRefused();

    expect(foot.style.marginTop).toBe('37px');
  });

  it('keeps the foot fixed when only the window’s height changes', async () => {
    const { foot } = await pressAndBeRefused();

    resizeTo(window.innerWidth);

    expect(foot.style.marginTop).toBe('37px');
  });

  it('lets the foot go when the window’s width changes', async () => {
    const { foot } = await pressAndBeRefused();

    resizeTo(window.innerWidth - 100);

    expect(foot.style.marginTop).toBe('');
  });

  const twoBooks = currentReads(read('p-1', 'b-1'), read('p-1', 'b-2'));
  const bothPages = [page(), page(), page(shelved('b-1', 'TO_READ'))];

  it('adds one book at a time, taking the next once the first is done', async () => {
    let finishFirst = () => {};
    const heldAdd = () => new Promise((resolve) => (finishFirst = () => resolve(added)));
    const api = renderPage({
      CurrentReads: twoBooks,
      ProfilePage: [
        ...bothPages,
        page(shelved('b-1', 'TO_READ')),
        page(shelved('b-1', 'TO_READ'), shelved('b-2', 'TO_READ')),
      ],
      AddToShelf: [heldAdd, added],
    });
    const [first, second] = await rows();
    const adds = () => operations(api).filter((name) => name === 'AddToShelf');

    await userEvent.click(within(first!).getByRole('button'));
    await vi.waitFor(() => expect(adds()).toHaveLength(1));
    const sent = operations(api).length;
    const waiting = within(second!).getByRole('button', { name: 'Want to read' });
    await userEvent.click(waiting);

    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    expect(operations(api)).toHaveLength(sent);

    finishFirst();
    await within(first!).findByText('On your Want to read shelf');
    await userEvent.click(within(second!).getByRole('button', { name: 'Want to read' }));

    expect(await within(second!).findByText('On your Want to read shelf')).toBeTruthy();
    expect(adds()).toHaveLength(2);
  });

  it('keeps one row’s result when the next row’s add fails', async () => {
    renderPage({
      CurrentReads: twoBooks,
      ProfilePage: [...bothPages, page(shelved('b-1', 'TO_READ'))],
      AddToShelf: [added, offline],
    });
    const [first, second] = await rows();

    await userEvent.click(within(first!).getByRole('button'));
    await within(first!).findByText('On your Want to read shelf');
    await userEvent.click(within(second!).getByRole('button'));

    expect((await within(second!).findByRole('alert')).textContent).toContain(UNREACHABLE);
    expect(within(first!).getByText('On your Want to read shelf')).toBeTruthy();
    expect(within(first!).queryByRole('alert')).toBeNull();
  });

  it('reads the shelf afresh when the same read is already in flight', async () => {
    const unanswered = () => new Promise(() => {});
    const { client } = renderPage({
      ProfilePage: [page(), unanswered, page(), page(shelved('b-1', 'TO_READ'))],
      AddToShelf: added,
    });
    await rows();
    void client.query({ query: ProfilePageDocument, variables: { id: 'p-2' }, fetchPolicy: 'network-only' });

    await press();

    expect(await (await section()).findByText('On your Want to read shelf')).toBeTruthy();
  });

  it('keeps the page up and says so when the shelf cannot be checked', async () => {
    const api = renderPage({ ProfilePage: [page(), offline] });

    await press();

    expect((await (await section()).findByRole('alert')).textContent).toContain(UNREACHABLE);
    expect(screen.getByRole('heading', { name: 'Sam', level: 1 })).toBeTruthy();
    expect(operations(api)).not.toContain('AddToShelf');
  });

  it('scrolls back by however far the row was pushed down', async () => {
    let rowTop = 500;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: rowTop }) as DOMRect);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (rowTop -= y as number));
    renderPage({
      ProfilePage: [page(), page(), page(shelved('b-1', 'TO_READ'))],
      AddToShelf: () => {
        rowTop = 640;
        return added;
      },
    });

    await press();
    await (await section()).findByText('On your Want to read shelf');

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 140);
    vi.restoreAllMocks();
  });

  it('keeps a scroll made while the book was added', async () => {
    let rowTop = 500;
    let scrollY = 900;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: rowTop }) as DOMRect);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => void (rowTop -= y as number));
    renderPage({
      ProfilePage: [page(), page(), page(shelved('b-1', 'TO_READ'))],
      AddToShelf: () => {
        rowTop = 800;
        scrollY = 600;
        window.dispatchEvent(new Event('scroll'));
        rowTop = 940;
        return added;
      },
    });

    await press();
    await (await section()).findByText('On your Want to read shelf');

    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 140);
    vi.restoreAllMocks();
  });
});
