import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import Home from '../src/Home.tsx';
import { fakeApi } from './fakeApi.ts';

const joinRequestCount = (count: number) => ({
  data: { family: { __typename: 'Family', id: 'f-1', joinRequestCount: count } },
});

const renderHome = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    CurrentReads: { data: { family: { __typename: 'Family', id: 'f-1', profiles: [], currentReads: [] } } },
    JoinRequestCount: joinRequestCount(0),
    ...handlers,
  });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const show = () =>
    render(
      <MemoryRouter>
        <ApolloProvider client={client}>
          <Home />
        </ApolloProvider>
      </MemoryRouter>,
    );
  const page = show();
  return { ...api, leaveAndReturn: () => (page.unmount(), show()) };
};

const family = (profiles: { id: string; name: string; emoji: string | null; color: string | null }[]) => ({
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      name: 'The Gnls',
      profiles: profiles.map((p) => ({ __typename: 'Profile', ...p })),
    },
  },
});

describe('Home', () => {
  it('asks who is reading, with a link to each profile’s page', async () => {
    renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: family([
        { id: 'p-1', name: 'Pat', emoji: null, color: null },
        { id: 'p-2', name: 'Sam', emoji: '🦊', color: '#3366cc' },
      ]),
    });
    expect(await screen.findByRole('heading', { name: 'Who’s reading?' })).toBeTruthy();
    expect(screen.getByText('The Gnls')).toBeTruthy();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Pat', '/p/p-1'],
      ['🦊Sam', '/p/p-2'],
      ['Parent settings', '/settings'],
    ]);
  });

  it('names each link by the reader alone, not by their emoji', async () => {
    renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: family([{ id: 'p-2', name: 'Sam', emoji: '🦊', color: null }]),
    });
    expect(await screen.findByRole('link', { name: 'Sam' })).toBeTruthy();
  });

  const oneReader = (reads: string[]) => ({
    Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
    Family: family([{ id: 'p-2', name: 'Sam', emoji: '🦊', color: null }]),
    CurrentReads: {
      data: {
        family: {
          __typename: 'Family',
          id: 'f-1',
          profiles: [{ __typename: 'Profile', id: 'p-2', name: 'Sam', emoji: '🦊', color: null }],
          currentReads: reads.map((title) => ({
            __typename: 'CurrentRead',
            profileId: 'p-2',
            book: { __typename: 'Book', id: title, title, authors: ['Ann Lee'], coverUrl: null },
          })),
        },
      },
    },
  });

  const ADD_FAMILY = 'Add the rest of your family in Parent settings';

  it('offers the colors below Parent settings', async () => {
    renderHome(oneReader([]));
    const settings = await screen.findByRole('link', { name: 'Parent settings' });
    const colors = screen.getByRole('group', { name: 'Colors' });
    expect(settings.compareDocumentPosition(colors)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('points a family of one to Settings to add the others', async () => {
    renderHome(oneReader([]));
    expect((await screen.findByRole('link', { name: ADD_FAMILY })).getAttribute('href')).toBe('/settings');
  });

  it('drops that line once there is a second reader', async () => {
    renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: family([
        { id: 'p-1', name: 'Pat', emoji: null, color: null },
        { id: 'p-2', name: 'Sam', emoji: null, color: null },
      ]),
    });
    await screen.findByRole('link', { name: 'Sam' });
    expect(screen.queryByRole('link', { name: ADD_FAMILY })).toBeNull();
  });

  it('shows the first book a reader has going, named after them in the link', async () => {
    renderHome(oneReader(['Holes']));
    expect(await screen.findByRole('link', { name: /^Sam\s*, reading\s*Holes$/ })).toBeTruthy();
  });

  it('counts the other books a reader has going', async () => {
    renderHome(oneReader(['Holes', 'Matilda', 'Wonder']));
    const link = await screen.findByRole('link', { name: /Holes\s*and 2 more$/ });
    expect(link.textContent).not.toContain('Matilda');
  });

  it('says nothing about reading for a reader with no current book', async () => {
    renderHome(oneReader([]));
    const link = await screen.findByRole('link', { name: 'Sam' });
    expect(link.textContent).toBe('🦊Sam');
  });

  it('still offers every reader when the current books cannot be loaded', async () => {
    const api = renderHome({
      ...oneReader([]),
      CurrentReads: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(await screen.findByRole('link', { name: 'Sam' })).toBeTruthy();
    await waitFor(() => expect(api.calls.map((c) => c.operationName)).toContain('CurrentReads'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('colours a profile’s border with their colour, and leaves it alone without one', async () => {
    renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: family([
        { id: 'p-1', name: 'Pat', emoji: null, color: null },
        { id: 'p-2', name: 'Sam', emoji: null, color: '#3366cc' },
      ]),
    });
    const sam = await screen.findByRole('link', { name: 'Sam' });
    // The card's ring reads this one variable; without one it uses the theme's own colour.
    expect(sam.style.getPropertyValue('--reader-color')).toMatch(/^(#3366cc|rgb\(51, 102, 204\))$/i);
    expect(screen.getByRole('link', { name: 'Pat' }).getAttribute('style')).toBeNull();
  });

  it('asks someone with no family to set one up, without asking the API for a family', async () => {
    const api = renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: null } } },
      JoinRequestStatus: {
        data: { joinRequestExpiresAt: null, joinRequestDenied: false, me: { __typename: 'Account', familyId: null } },
      },
    });
    expect(await screen.findByRole('heading', { name: 'Welcome to Family Library' })).toBeTruthy();
    // Someone with no family is also asked what became of a request, never for a family.
    expect(api.calls.map((c) => c.operationName)).toEqual(['Me', 'JoinRequestStatus']);
  });

  it('shows an error when the API refuses', async () => {
    renderHome({ Me: { errors: [{ message: 'Not authorized', extensions: { code: 'FORBIDDEN' } }] } });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Not authorized');
  });

  it('sends the bearer token with every query', async () => {
    const api = renderHome({
      Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
      Family: family([]),
    });
    await screen.findByRole('heading', { name: 'Who’s reading?' });
    expect(api.calls).toEqual([
      { operationName: 'Me', authorization: 'Bearer tok' },
      { operationName: 'Family', authorization: 'Bearer tok' },
      { operationName: 'JoinRequestCount', authorization: 'Bearer tok' },
      { operationName: 'CurrentReads', authorization: 'Bearer tok' },
    ]);
  });
});

describe('the note that someone is asking to join', () => {
  const home = {
    Me: { data: { me: { __typename: 'Account', familyId: 'f-1' } } },
    Family: family([{ id: 'p-2', name: 'Sam', emoji: null, color: null }]),
  };
  const note = () => screen.queryByText(/asking to join your family/);
  const asked = (api: ReturnType<typeof renderHome>) =>
    api.calls.filter((c) => c.operationName === 'JoinRequestCount').length;

  it.each([
    [1, 'Someone is asking to join your family. A parent can answer in Parent settings.'],
    [3, '3 people are asking to join your family. A parent can answer in Parent settings.'],
  ])('says so once when %i asked, with a link to Parent settings', async (count, words) => {
    renderHome({ ...home, JoinRequestCount: joinRequestCount(count) });
    const shown = await screen.findByText(/asking to join your family/);
    expect(shown.textContent).toBe(words);
    expect(within(shown).getByRole('link', { name: 'Parent settings' }).getAttribute('href')).toBe('/settings');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is not there when nobody is asking', async () => {
    const api = renderHome(home);
    await screen.findByRole('link', { name: 'Sam' });
    await waitFor(() => expect(asked(api)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(note()).toBeNull();
  });

  it('offers every reader before the number has arrived', async () => {
    const api = renderHome({ ...home, JoinRequestCount: () => new Promise(() => {}) });
    expect(await screen.findByRole('link', { name: 'Sam' })).toBeTruthy();
    await waitFor(() => expect(asked(api)).toBe(1));
    expect(note()).toBeNull();
  });

  it('shows nothing when the number cannot be loaded', async () => {
    const api = renderHome({
      ...home,
      JoinRequestCount: () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await screen.findByRole('link', { name: 'Sam' });
    await waitFor(() => expect(asked(api)).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(note()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not come back from the cache once the last request is answered', async () => {
    let waiting = 1;
    const api = renderHome({ ...home, JoinRequestCount: () => Promise.resolve(joinRequestCount(waiting)) });
    await screen.findByText(/asking to join your family/);

    waiting = 0;
    api.leaveAndReturn();

    expect(note()).toBeNull();
    await waitFor(() => expect(asked(api)).toBe(2));
    expect(note()).toBeNull();
  });
});
