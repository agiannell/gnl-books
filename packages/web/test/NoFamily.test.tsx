import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import Home from '../src/Home.tsx';
import { JoinRequestStatusDocument } from '../src/queries.generated.ts';
import { fakeApi } from './fakeApi.ts';

const account = (familyId: string | null) => ({ __typename: 'Account', familyId });
const noFamily = { data: { me: account(null) } };
const family = {
  data: {
    family: {
      __typename: 'Family',
      id: 'f-1',
      name: 'The Gnls',
      profiles: [{ __typename: 'Profile', id: 'p-1', name: 'Pat', emoji: null, color: null }],
    },
  },
};

const status = ({ expiresAt = null as string | null, denied = false, familyId = null as string | null } = {}) => ({
  data: { joinRequestExpiresAt: expiresAt, joinRequestDenied: denied, me: account(familyId) },
});
const nothing = status();
const waiting = status({ expiresAt: '2026-12-24T12:00:00.000Z' });
const denied = status({ denied: true });
const approved = status({ familyId: 'f-1' });
const sent = { data: { requestToJoin: true } };
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });

const renderHome = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ Me: noFamily, JoinRequestStatus: nothing, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  render(
    <MemoryRouter>
      <ApolloProvider client={client}>
        <Home />
      </ApolloProvider>
    </MemoryRouter>,
  );
  return { ...api, client };
};

const sentOf = (api: ReturnType<typeof fakeApi>, operationName: string) =>
  api.calls.filter((c) => c.operationName === operationName).length;
const requests = (api: ReturnType<typeof fakeApi>) =>
  api.calls.flatMap((c, i) => (c.operationName === 'RequestToJoin' ? [api.variables[i]] : []));

const heading = (name: string) => screen.findByRole('heading', { name });
const button = (name: string) => screen.getByRole('button', { name });

const openJoin = async (user = userEvent.setup()) => {
  await user.click(await screen.findByRole('button', { name: 'Join someone else’s family instead' }));
  return user;
};
const ask = async (user: ReturnType<typeof userEvent.setup>, email: string) => {
  if (email) await user.type(screen.getByLabelText('Their sign-in email'), email);
  await user.click(button('Ask to join'));
};

describe('a signed-in user with no family', () => {
  it('is offered setting up a family first, with a way to join one instead', async () => {
    renderHome({});
    expect(await heading('Welcome to Family Library')).toBeTruthy();
    expect(button('Join someone else’s family instead')).toBeTruthy();
  });

  it('asks for the email an adult in that family signs in with when they choose to join', async () => {
    renderHome({});
    await openJoin();
    expect(screen.getByRole('heading', { name: 'Join a family' })).toBeTruthy();
    expect(screen.getByText(/the email an adult in the family you want to join signs in with/)).toBeTruthy();
    expect(screen.getByLabelText('Their sign-in email')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Welcome to Family Library' })).toBeNull();
  });

  it('can go back to setting up their own family', async () => {
    renderHome({});
    const user = await openJoin();
    await user.click(button('Set up my own family instead'));
    expect(await heading('Welcome to Family Library')).toBeTruthy();
  });

  // A failed lookup must never stand between someone and setting up a family.
  it('shows the setup form when the lookup itself fails', async () => {
    renderHome({ JoinRequestStatus: failure('Something broke') });
    expect(await heading('Welcome to Family Library')).toBeTruthy();
  });

  it('does not flash the setup form while it finds out', async () => {
    let answer!: (reply: unknown) => void;
    const api = renderHome({ JoinRequestStatus: () => new Promise((resolve) => (answer = resolve)) });
    await waitFor(() => expect(sentOf(api, 'JoinRequestStatus')).toBe(1));
    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Welcome to Family Library' })).toBeNull();
    answer(denied);
    expect(await heading('Request declined')).toBeTruthy();
  });

  it('sends the parent’s email, trimmed, and says what happens next', async () => {
    const api = renderHome({ JoinRequestStatus: [nothing, waiting], RequestToJoin: sent });
    const user = await openJoin();
    await ask(user, '  parent@example.test ');
    expect(await heading('Request sent')).toBeTruthy();
    expect(requests(api)).toEqual([{ parentEmail: 'parent@example.test' }]);
    expect(document.body.textContent).toContain(
      'If parent@example.test belongs to a family, a parent can now approve you',
    );
    expect(document.body.textContent).toContain('The request runs out on Dec 24, 2026.');
  });

  // The API answers the same for an email that belongs to no family, so the page must not hint at it.
  it('says the same thing whatever the email, so it cannot be used to find families', async () => {
    renderHome({ JoinRequestStatus: [nothing, waiting], RequestToJoin: sent });
    const user = await openJoin();
    await ask(user, 'nobody-at-all@example.test');
    await heading('Request sent');
    const page = document.body.textContent ?? '';
    expect(page).toContain('If nobody-at-all@example.test belongs to a family');
    expect(page).not.toMatch(/not found|no family|doesn.t exist|unknown/i);
  });

  it('still says it was sent when what became of it cannot be read back', async () => {
    renderHome({ JoinRequestStatus: [nothing, failure('Something broke')], RequestToJoin: sent });
    const user = await openJoin();
    await ask(user, 'parent@example.test');
    expect(await heading('Request sent')).toBeTruthy();
    expect(document.body.textContent).toContain('The request lasts 7 days.');
  });

  it.each(['', '   ', 'no-at-sign', 'a@b', 'two words@example.test'])(
    'catches the typo %j before asking the API',
    async (email) => {
      const api = renderHome({});
      const user = await openJoin();
      await ask(user, email);
      expect((await screen.findByRole('alert')).textContent).toContain(
        'the email an adult in that family signs in with',
      );
      expect(requests(api)).toEqual([]);
    },
  );

  it('shows the API’s reason when the request is refused, and keeps the email typed', async () => {
    renderHome({ RequestToJoin: failure('Verify your email address before asking to join a family') });
    const user = await openJoin();
    await ask(user, 'parent@example.test');
    expect((await screen.findByRole('alert')).textContent).toContain('Verify your email address');
    expect((screen.getByLabelText('Their sign-in email') as HTMLInputElement).value).toBe('parent@example.test');
  });

  it('lets them try another email after sending one, starting from the one they sent', async () => {
    renderHome({ JoinRequestStatus: [nothing, waiting], RequestToJoin: sent });
    const user = await openJoin();
    await ask(user, 'first@example.test');
    await user.click(await screen.findByRole('button', { name: 'Use a different email' }));
    expect((screen.getByLabelText('Their sign-in email') as HTMLInputElement).value).toBe('first@example.test');
  });

  describe('who leaves the form while the request is being sent', () => {
    const heldSend = () => {
      let answer!: () => void;
      const reply = () => new Promise((resolve) => (answer = () => resolve(sent)));
      return { reply, finish: () => act(async () => answer()) };
    };

    const sendThenSetUp = async (handlers: Parameters<typeof fakeApi>[0]) => {
      const send = heldSend();
      const api = renderHome({ RequestToJoin: send.reply, ...handlers });
      const user = await openJoin();
      await ask(user, 'first@example.test');
      await user.click(button('Set up my own family instead'));
      return { api, user, send };
    };

    it('stays on the setup form, with what they typed, and finds the request from there', async () => {
      const { api, user, send } = await sendThenSetUp({ JoinRequestStatus: [nothing, waiting] });
      await user.type(screen.getByLabelText('Family name'), 'The Gnls');
      await send.finish();
      await waitFor(() => expect(sentOf(api, 'JoinRequestStatus')).toBe(2));
      expect((screen.getByLabelText('Family name') as HTMLInputElement).value).toBe('The Gnls');
      await user.click(button('Join someone else’s family instead'));
      expect(screen.getByRole('heading', { name: 'Request sent' })).toBeTruthy();
    });

    it('stays on a new join form, with what they typed there', async () => {
      const { api, user, send } = await sendThenSetUp({ JoinRequestStatus: [nothing, waiting] });
      await user.click(button('Join someone else’s family instead'));
      await user.type(screen.getByLabelText('Their sign-in email'), 'second@');
      await send.finish();
      await waitFor(() => expect(sentOf(api, 'JoinRequestStatus')).toBe(2));
      expect((screen.getByLabelText('Their sign-in email') as HTMLInputElement).value).toBe('second@');
    });
  });

  it('says it was sent when the first lookup had failed', async () => {
    renderHome({ JoinRequestStatus: [failure('Something broke'), waiting], RequestToJoin: sent });
    const user = await openJoin();
    await ask(user, 'parent@example.test');
    expect(await heading('Request sent')).toBeTruthy();
  });

  describe('who is still waiting when they open the app', () => {
    it('sees that the request is sent and when it runs out, not the setup form', async () => {
      renderHome({ JoinRequestStatus: waiting });
      expect(await heading('Request sent')).toBeTruthy();
      expect(document.body.textContent).toContain('If the email you gave belongs to a family');
      expect(document.body.textContent).toContain('The request runs out on Dec 24, 2026.');
      expect(screen.queryByRole('heading', { name: 'Welcome to Family Library' })).toBeNull();
    });

    it('can ask with a different email', async () => {
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      await userEvent.setup().click(button('Use a different email'));
      expect(screen.getByRole('heading', { name: 'Join a family' })).toBeTruthy();
    });

    it('can set up their own family, and go back to the request from there', async () => {
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      const user = userEvent.setup();
      await user.click(button('Set up my own family instead'));
      expect(screen.getByRole('heading', { name: 'Welcome to Family Library' })).toBeTruthy();
      await user.click(button('Join someone else’s family instead'));
      expect(screen.getByRole('heading', { name: 'Request sent' })).toBeTruthy();
    });
  });

  describe('while the request is on screen', () => {
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const wait = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
    const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const setVisibility = (state: DocumentVisibilityState) => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };

    it('shows the family by itself once a parent approves', async () => {
      renderHome({ JoinRequestStatus: [waiting, approved], Family: family });
      await heading('Request sent');
      await wait(30);
      expect(await heading('Who’s reading?')).toBeTruthy();
    });

    it.each([
      ['the request still open', waiting, 'The request runs out on Dec 24, 2026.'],
      ['a denial', denied, 'declined your request'],
    ])('catches up with %s after a send that could not be read back', async (_name, later, words) => {
      renderHome({ JoinRequestStatus: [nothing, failure('Something broke'), later], RequestToJoin: sent });
      const typist = user();
      await openJoin(typist);
      await ask(typist, 'parent@example.test');
      await heading('Request sent');
      await wait(30);
      await waitFor(() => expect(document.body.textContent).toContain(words));
    });

    it('shows a denial that reads the same as the one before, after a send that could not be read back', async () => {
      renderHome({ JoinRequestStatus: [denied, failure('Something broke'), denied], RequestToJoin: sent });
      const typist = user();
      await typist.click(await screen.findByRole('button', { name: 'Ask another family' }));
      await ask(typist, 'other@example.test');
      await heading('Request sent');
      await wait(30);
      expect(await heading('Request declined')).toBeTruthy();
    });

    it('takes away the complaint about a failed check once a later one is answered', async () => {
      renderHome({ JoinRequestStatus: [waiting, failure('Something broke'), waiting] });
      await heading('Request sent');
      await user().click(button('Check again'));
      expect(await screen.findByRole('alert')).toBeTruthy();
      await wait(30);
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    // A denial made between the lookups of the two join fields reads as neither.
    it('asks once more before believing there is nothing to wait for', async () => {
      renderHome({ JoinRequestStatus: [waiting, nothing, denied] });
      await heading('Request sent');
      await wait(30);
      expect(await heading('Request declined')).toBeTruthy();
    });

    it('shows a denial by itself', async () => {
      renderHome({ JoinRequestStatus: [waiting, denied] });
      await heading('Request sent');
      await wait(30);
      expect(await heading('Request declined')).toBeTruthy();
    });

    it('goes back to the first page once the request runs out, and stops asking', async () => {
      const api = renderHome({ JoinRequestStatus: [waiting, nothing] });
      await heading('Request sent');
      await wait(30);
      expect(await heading('Welcome to Family Library')).toBeTruthy();
      const asked = sentOf(api, 'JoinRequestStatus');
      await wait(120);
      expect(sentOf(api, 'JoinRequestStatus')).toBe(asked);
    });

    it('asks nothing while the tab is hidden', async () => {
      const api = renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      setVisibility('hidden');
      await wait(120);
      expect(sentOf(api, 'JoinRequestStatus')).toBe(1);
    });

    it('asks at once when the tab is shown again', async () => {
      const api = renderHome({ JoinRequestStatus: [waiting, denied] });
      await heading('Request sent');
      setVisibility('hidden');
      setVisibility('visible');
      expect(await heading('Request declined')).toBeTruthy();
      expect(sentOf(api, 'JoinRequestStatus')).toBe(2);
    });

    it('leaves focus where it is, with no spinner and no words, when nothing changed', async () => {
      let answer!: (reply: unknown) => void;
      renderHome({ JoinRequestStatus: [waiting, () => new Promise((resolve) => (answer = resolve))] });
      await heading('Request sent');
      button('Use a different email').focus();
      await wait(30);
      expect(screen.queryByText('Loading…')).toBeNull();
      expect(button('Check again')).toBeTruthy();
      await act(async () => answer(waiting));
      expect(document.activeElement).toBe(button('Use a different email'));
      expect(screen.getByRole('status').textContent).toBe('');
    });

    it('keeps the page, without a complaint, when a check by itself fails', async () => {
      const api = renderHome({ JoinRequestStatus: [waiting, failure('Something broke'), denied] });
      await heading('Request sent');
      await wait(30);
      await waitFor(() => expect(sentOf(api, 'JoinRequestStatus')).toBe(2));
      expect(screen.getByRole('heading', { name: 'Request sent' })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      await wait(30);
      expect(await heading('Request declined')).toBeTruthy();
    });

    it('does not ask, so never clears typing, once they are filling in a form', async () => {
      const api = renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      const typist = user();
      await typist.click(button('Use a different email'));
      await typist.type(screen.getByLabelText('Their sign-in email'), 'half@');
      await wait(120);
      expect(sentOf(api, 'JoinRequestStatus')).toBe(1);
      expect((screen.getByLabelText('Their sign-in email') as HTMLInputElement).value).toBe('half@');
    });

    it('says nothing is new, with the time, when they check again', async () => {
      vi.setSystemTime(new Date(2026, 11, 18, 15, 5));
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      await user().click(button('Check again'));
      await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Nothing new yet, as of 3:05 PM.'));
    });

    it('announces it again on the next press, by taking the words away first', async () => {
      let answer!: (reply: unknown) => void;
      renderHome({ JoinRequestStatus: [waiting, waiting, () => new Promise((resolve) => (answer = resolve))] });
      await heading('Request sent');
      const presser = user();
      await presser.click(button('Check again'));
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Nothing new yet'));
      await presser.click(button('Check again'));
      expect(screen.getByRole('status').textContent).toBe('');
      await act(async () => answer(waiting));
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Nothing new yet'));
    });

    it('says so, and keeps the page, when a check they asked for fails', async () => {
      renderHome({
        JoinRequestStatus: [
          waiting,
          () => {
            throw new TypeError('Failed to fetch');
          },
        ],
      });
      await heading('Request sent');
      await user().click(button('Check again'));
      expect((await screen.findByRole('alert')).textContent).toContain('reach the server');
      expect(screen.getByRole('heading', { name: 'Request sent' })).toBeTruthy();
      expect(screen.getByRole('status').textContent).toBe('');
    });
  });

  describe('where focus goes around a request to join', () => {
    const emailBox = () => screen.getByLabelText('Their sign-in email') as HTMLInputElement;
    const headingNamed = (name: string) => screen.getByRole('heading', { name });
    const held = () => {
      let release!: (reply: unknown) => void;
      const reply = new Promise((resolve) => (release = resolve));
      return { handler: () => reply, answer: (value: unknown) => act(async () => release(value)) };
    };
    const unreachable = () => {
      throw new TypeError('Failed to fetch');
    };

    it.each([
      ['a refused', failure('Verify your email address')],
      ['a failed', unreachable],
    ])('stays on the button after %s request, keeping the email', async (_name, reply) => {
      renderHome({ RequestToJoin: reply });
      const user = await openJoin();
      await ask(user, 'parent@example.test');
      await screen.findByRole('alert');
      expect(document.activeElement).toBe(button('Ask to join'));
      expect(emailBox().value).toBe('parent@example.test');
    });

    it('stays in the email box after a refused request sent with Enter', async () => {
      renderHome({ RequestToJoin: failure('Verify your email address') });
      const user = await openJoin();
      await user.type(emailBox(), 'parent@example.test{Enter}');
      await screen.findByRole('alert');
      expect(document.activeElement).toBe(emailBox());
    });

    it('does not disable the button while the request is out', async () => {
      renderHome({ RequestToJoin: held().handler });
      const user = await openJoin();
      await ask(user, 'parent@example.test');
      expect(button('Sending…').hasAttribute('disabled')).toBe(false);
      expect(button('Sending…').getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(button('Sending…'));
    });

    it('sends one request for a second press or Enter while it is out', async () => {
      const api = renderHome({ RequestToJoin: held().handler });
      const user = await openJoin();
      await ask(user, 'parent@example.test');
      await user.click(button('Sending…'));
      await user.type(emailBox(), '{Enter}');
      expect(sentOf(api, 'RequestToJoin')).toBe(1);
    });

    it('sends one request for two submits before the wait is drawn', async () => {
      const api = renderHome({ RequestToJoin: held().handler });
      const user = await openJoin();
      await user.type(emailBox(), 'parent@example.test');
      const form = emailBox().closest('form')!;
      await act(async () => {
        form.requestSubmit();
        form.requestSubmit();
      });
      expect(sentOf(api, 'RequestToJoin')).toBe(1);
    });

    it('goes to the "Request sent" heading once the request is sent', async () => {
      renderHome({ JoinRequestStatus: [nothing, waiting], RequestToJoin: sent });
      const user = await openJoin();
      await ask(user, 'parent@example.test');
      await heading('Request sent');
      expect(document.activeElement).toBe(headingNamed('Request sent'));
    });

    it('stays where they moved it while the request was out', async () => {
      const send = held();
      renderHome({ JoinRequestStatus: [nothing, waiting], RequestToJoin: send.handler });
      const user = await openJoin();
      await ask(user, 'parent@example.test');
      const elsewhere = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => elsewhere.remove());
      elsewhere.focus();
      await send.answer(sent);
      await heading('Request sent');
      expect(document.activeElement).toBe(elsewhere);
    });

    it('goes to the "Join a family" heading after "Use a different email"', async () => {
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      await userEvent.setup().click(button('Use a different email'));
      expect(document.activeElement).toBe(headingNamed('Join a family'));
    });

    it('stays on "Check again", which is never disabled, when nothing is new', async () => {
      const check = held();
      renderHome({ JoinRequestStatus: [waiting, check.handler] });
      await heading('Request sent');
      await userEvent.setup().click(button('Check again'));
      expect(button('Checking…').hasAttribute('disabled')).toBe(false);
      await check.answer(waiting);
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Nothing new yet'));
      expect(document.activeElement).toBe(button('Check again'));
    });

    it.each([
      ['"Join someone else’s family instead"', nothing, 'Join someone else’s family instead', 'Join a family'],
      ['"Set up my own family" after a denial', denied, 'Set up my own family', 'Welcome to Family Library'],
      ['"Ask another family"', denied, 'Ask another family', 'Join a family'],
      [
        '"Set up my own family instead" on a request',
        waiting,
        'Set up my own family instead',
        'Welcome to Family Library',
      ],
    ])('goes to the new heading, at the top, after %s', async (_name, first, press, next) => {
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      onTestFinished(() => scroll.mockRestore());
      renderHome({ JoinRequestStatus: first });
      await userEvent.setup().click(await screen.findByRole('button', { name: press }));
      expect(document.activeElement).toBe(headingNamed(next));
      expect(document.activeElement!.hasAttribute('data-no-ring')).toBe(true);
      expect(scroll).toHaveBeenCalledWith(0, 0);
    });

    it('goes to the heading after "Set up my own family instead" and back to the request', async () => {
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      const user = userEvent.setup();
      await user.click(button('Set up my own family instead'));
      await user.click(button('Join someone else’s family instead'));
      expect(document.activeElement).toBe(headingNamed('Request sent'));
    });

    it('goes to the "Welcome" heading after "Set up my own family instead" on the join form', async () => {
      renderHome({});
      const user = await openJoin();
      await user.click(button('Set up my own family instead'));
      expect(document.activeElement).toBe(headingNamed('Welcome to Family Library'));
    });

    it('moves nothing when the page opens', async () => {
      renderHome({ JoinRequestStatus: waiting });
      await heading('Request sent');
      expect(document.activeElement).toBe(document.body);
    });

    it.each([
      ['a denial', [waiting, denied], 'Request declined'],
      ['a request that ran out', [waiting, nothing], 'Welcome to Family Library'],
      ['a denial between the two lookups', [waiting, nothing, denied], 'Request declined'],
    ])('goes to the new heading when "Check again" brings %s', async (_name, replies, next) => {
      renderHome({ JoinRequestStatus: replies });
      await heading('Request sent');
      await userEvent.setup().click(button('Check again'));
      await waitFor(() => expect(document.activeElement).toBe(headingNamed(next)));
    });

    it('goes to the family’s heading, once it has loaded, when "Check again" brings an approval', async () => {
      const load = held();
      renderHome({
        JoinRequestStatus: [waiting, approved],
        Family: load.handler,
        CurrentReads: failure('Something broke'),
      });
      await heading('Request sent');
      await userEvent.setup().click(button('Check again'));
      await screen.findByText('Loading…');
      await load.answer(family);
      await heading('Who’s reading?');
      expect(document.activeElement).toBe(headingNamed('Who’s reading?'));
    });

    // Long enough for a released answer to be drawn and acted on.
    const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 20)));

    it.each([
      ['"Set up my own family instead"', ['Set up my own family instead']],
      ['"Use a different email"', ['Use a different email']],
      ['leaving and coming back', ['Set up my own family instead', 'Join someone else’s family instead']],
    ])('moves nothing when "Check again" is answered after %s', async (_name, presses) => {
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      onTestFinished(() => scroll.mockRestore());
      const check = held();
      renderHome({ JoinRequestStatus: [waiting, check.handler] });
      await heading('Request sent');
      const user = userEvent.setup();
      await user.click(button('Check again'));
      for (const name of presses) await user.click(button(name));
      (document.activeElement as HTMLElement).blur();
      scroll.mockClear();
      await check.answer(denied);
      await settle();
      expect(document.activeElement).toBe(document.body);
      expect(scroll).not.toHaveBeenCalled();
    });

    it.each([
      ['Ask another family', 'Join a family'],
      ['Set up my own family', 'Welcome to Family Library'],
    ])('moves nothing when "Check again" is answered after "%s" on the denial', async (press, form) => {
      const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      onTestFinished(() => scroll.mockRestore());
      const check = held();
      const { client } = renderHome({ JoinRequestStatus: [waiting, check.handler] });
      await heading('Request sent');
      const user = userEvent.setup();
      await user.click(button('Check again'));
      // Written straight to the cache, as another answer would be, while theirs is still out.
      act(() => void client.writeQuery({ query: JoinRequestStatusDocument, data: denied.data }));
      await user.click(await screen.findByRole('button', { name: press }));
      (document.activeElement as HTMLElement).blur();
      scroll.mockClear();
      await check.answer(denied);
      await settle();
      expect(headingNamed(form)).toBeTruthy();
      expect(document.activeElement).toBe(document.body);
      expect(scroll).not.toHaveBeenCalled();
    });

    it('leaves focus where they moved it while "Check again" was out', async () => {
      const check = held();
      renderHome({ JoinRequestStatus: [waiting, check.handler] });
      await heading('Request sent');
      await userEvent.setup().click(button('Check again'));
      const elsewhere = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => elsewhere.remove());
      elsewhere.focus();
      await check.answer(denied);
      await heading('Request declined');
      expect(document.activeElement).toBe(elsewhere);
    });

    it.each([
      ['found nothing new', waiting, 'status'],
      ['failed', unreachable, 'alert'],
    ])('moves nothing for an automatic answer after "Check again" %s', async (_name, reply, role) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => void vi.useRealTimers());
      // An approval, which renders Home: a move left due by the check would happen then.
      renderHome({ JoinRequestStatus: [waiting, reply, approved], Family: family, CurrentReads: failure('Broke') });
      await heading('Request sent');
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(button('Check again'));
      await waitFor(() => expect(screen.getByRole(role).textContent).not.toBe(''));
      (document.activeElement as HTMLElement).blur();
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await heading('Who’s reading?');
      expect(document.activeElement).toBe(document.body);
    });

    it('moves nothing when an automatic check runs alongside one that finds nothing new', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => void vi.useRealTimers());
      const check = held();
      renderHome({
        JoinRequestStatus: [waiting, check.handler, approved],
        Family: family,
        CurrentReads: failure('Broke'),
      });
      await heading('Request sent');
      await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(button('Check again'));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await check.answer(waiting);
      await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Nothing new yet'));
      (document.activeElement as HTMLElement).blur();
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await heading('Who’s reading?');
      expect(document.activeElement).toBe(document.body);
    });

    it('moves nothing when an automatic check finds an approval', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      onTestFinished(() => void vi.useRealTimers());
      renderHome({ JoinRequestStatus: [waiting, approved], Family: family, CurrentReads: failure('Something broke') });
      await heading('Request sent');
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await heading('Who’s reading?');
      expect(document.activeElement).toBe(document.body);
    });

    it('checks once for a second press of "Check again" while it is out', async () => {
      const api = renderHome({ JoinRequestStatus: [waiting, held().handler] });
      await heading('Request sent');
      const user = userEvent.setup();
      await user.click(button('Check again'));
      await user.click(button('Checking…'));
      expect(sentOf(api, 'JoinRequestStatus')).toBe(2);
    });
  });

  describe('when a parent declined their request', () => {
    it('says so first, instead of the setup form', async () => {
      renderHome({ JoinRequestStatus: denied });
      expect(await heading('Request declined')).toBeTruthy();
      expect(document.body.textContent).toContain('A parent of that family declined your request to join.');
      expect(screen.queryByRole('heading', { name: 'Welcome to Family Library' })).toBeNull();
    });

    it('offers setting up their own family', async () => {
      renderHome({ JoinRequestStatus: denied });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Set up my own family' }));
      expect(await heading('Welcome to Family Library')).toBeTruthy();
    });

    it('says that family can be asked again after a week', async () => {
      renderHome({ JoinRequestStatus: denied });
      await heading('Request declined');
      expect(document.body.textContent).toContain('You can ask that family again after a week.');
    });

    it('offers asking another family', async () => {
      renderHome({ JoinRequestStatus: denied });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Ask another family' }));
      expect(await heading('Join a family')).toBeTruthy();
    });

    it('is not shown to someone nobody has declined', async () => {
      renderHome({});
      expect(await heading('Welcome to Family Library')).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Request declined' })).toBeNull();
    });

    it('is shown again if the next request is declined too, after they asked again', async () => {
      renderHome({ RequestToJoin: sent, JoinRequestStatus: [denied, waiting, denied] });
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Ask another family' }));
      await ask(user, 'other@example.test');
      await heading('Request sent');
      await user.click(button('Check again'));
      expect(await heading('Request declined')).toBeTruthy();
    });
  });
});
