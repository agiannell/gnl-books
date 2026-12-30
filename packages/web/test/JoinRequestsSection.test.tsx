import { ApolloProvider } from '@apollo/client/react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { fakeApi } from './fakeApi.ts';

vi.mock('react-oidc-context', () => ({ useAuth: () => ({}) }));

const request = (
  id: string,
  email: string,
  requestedAt = '2026-11-11T12:00:00.000Z',
  expiresAt = '2026-11-18T12:00:00.000Z',
) => ({
  __typename: 'JoinRequest',
  id,
  email,
  requestedAt,
  expiresAt,
});
const requests = (...items: ReturnType<typeof request>[]) => ({
  data: { family: { __typename: 'Family', id: 'f-1', joinRequests: items } },
});
const failure = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });
const renewed = () => ({
  data: {
    renewParentUnlock: {
      __typename: 'ParentUnlock',
      token: 'parent',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    },
  },
});

const renderSettings = (handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({
    SettingsProfiles: { data: { family: { __typename: 'Family', id: 'f-1', name: 'The Gnls', profiles: [] } } },
    SettingsGoals: { data: { family: { __typename: 'Family', id: 'f-1', today: '2026-06-15', profiles: [] } } },
    SettingsTimezone: { data: { family: { __typename: 'Family', id: 'f-1', timezone: 'America/Chicago' } } },
    SettingsAdults: { data: { family: { __typename: 'Family', id: 'f-1', adults: [] } } },
    RenewParentUnlock: renewed,
    ...handlers,
  });
  const session = createParentSession();
  session.set({ token: 'parent', expiresAt: Date.now() + 600_000 });
  const client = createApolloClient({
    getAccessToken: async () => 'tok',
    getParentToken: session.getToken,
    fetch: api.fetch,
  });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: ['/settings'] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={session}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return { ...api, client };
};

const section = async () => within(await screen.findByRole('region', { name: 'Join requests' }));
const sent = (api: ReturnType<typeof fakeApi>, name: string) =>
  api.calls.flatMap((c, i) => (c.operationName === name ? [api.variables[i]] : []));

describe('the join requests section of the settings', () => {
  it('says so when no one is waiting, and warns what approving gives', async () => {
    renderSettings({ SettingsJoinRequests: requests() });
    const s = await section();
    expect(await s.findByText('No one is waiting to join.')).toBeTruthy();
    expect(s.getByText(/Only approve people you know/).textContent).toContain(
      'by entering the email an adult in it signs in with.',
    );
    expect(s.queryByRole('button')).toBeNull();
  });

  it('says the day each request runs out, in the viewer’s own day', async () => {
    renderSettings({
      SettingsJoinRequests: requests(
        request(
          'r-1',
          'alex@example.test',
          new Date(2026, 11, 20, 23, 30).toISOString(),
          new Date(2026, 11, 27, 23, 30).toISOString(),
        ),
      ),
    });
    const s = await section();
    expect(await s.findByText('Asked on Dec 20, 2026. Runs out on Dec 27, 2026')).toBeTruthy();
  });

  it('lists who is asking, by their email, with when', async () => {
    renderSettings({
      SettingsJoinRequests: requests(
        request('r-1', 'alex@example.test', new Date(2026, 10, 11, 12).toISOString()),
        request('r-2', 'recruiter@example.test', new Date(2026, 10, 12, 12).toISOString()),
      ),
    });
    const s = await section();
    expect(await s.findByText('alex@example.test')).toBeTruthy();
    expect(s.getByText('recruiter@example.test')).toBeTruthy();
    expect(s.getByText(/^Asked on Nov 11, 2026/)).toBeTruthy();
    expect(s.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Approve alex@example.test',
      'Deny alex@example.test',
      'Approve recruiter@example.test',
      'Deny recruiter@example.test',
    ]);
  });

  it('approves the request that was chosen, then shows what is left', async () => {
    const api = renderSettings({
      SettingsJoinRequests: [
        requests(request('r-1', 'alex@example.test'), request('r-2', 'recruiter@example.test')),
        requests(request('r-2', 'recruiter@example.test')),
      ],
      ApproveJoinRequest: { data: { approveJoinRequest: true } },
    });
    const s = await section();
    const user = userEvent.setup();
    await user.click(await s.findByRole('button', { name: 'Approve alex@example.test' }));
    await user.click(s.getByRole('button', { name: 'Yes, let them in: alex@example.test' }));
    await waitFor(() => expect(s.queryByText('alex@example.test')).toBeNull());
    expect(sent(api, 'ApproveJoinRequest')).toEqual([{ requestId: 'r-1' }]);
    expect(s.getByText('recruiter@example.test')).toBeTruthy();
  });

  it('denies the request that was chosen, and never approves it', async () => {
    const api = renderSettings({
      SettingsJoinRequests: [requests(request('r-1', 'alex@example.test')), requests()],
      DenyJoinRequest: { data: { denyJoinRequest: true } },
    });
    const s = await section();
    const user = userEvent.setup();
    await user.click(await s.findByRole('button', { name: 'Deny alex@example.test' }));
    await user.click(s.getByRole('button', { name: 'Yes, deny: alex@example.test' }));
    expect(await s.findByText('No one is waiting to join.')).toBeTruthy();
    expect(sent(api, 'DenyJoinRequest')).toEqual([{ requestId: 'r-1' }]);
    expect(sent(api, 'ApproveJoinRequest')).toEqual([]);
  });

  it('shows the API’s message when the requests cannot be loaded', async () => {
    renderSettings({ SettingsJoinRequests: failure('Not authorized') });
    const s = await section();
    expect((await s.findByRole('alert')).textContent).toContain('Not authorized');
  });
});

const ALEX = 'alex@example.test';
const SAM = 'sam@example.test';
const alex = request('r-1', ALEX);
const sam = request('r-2', SAM);

const ANSWERS = [
  {
    opener: 'Approve',
    question: `Let ${ALEX} into your family? They will see every reader’s books, ratings and reviews, and can add and change books.`,
    yes: `Yes, let them in: ${ALEX}`,
    no: `Not yet: ${ALEX}`,
    operation: 'ApproveJoinRequest',
    reply: { data: { approveJoinRequest: true } },
    confirmation: `${ALEX} is in your family`,
  },
  {
    opener: 'Deny',
    question: `Deny the request from ${ALEX}? They will be told, and can ask to join your family again after a week.`,
    yes: `Yes, deny: ${ALEX}`,
    no: `Keep the request: ${ALEX}`,
    operation: 'DenyJoinRequest',
    reply: { data: { denyJoinRequest: true } },
    confirmation: 'Request denied',
  },
];

const open = async (handlers: Record<string, unknown>) => {
  const api = renderSettings({ SettingsJoinRequests: requests(alex, sam), ...handlers });
  const s = await section();
  await s.findByText(ALEX);
  const user = userEvent.setup();
  const button = (name: string) => s.getByRole<HTMLButtonElement>('button', { name });
  const press = (name: string) => user.click(button(name));
  return { api, s, user, button, press };
};

const held = (reply: unknown) => {
  let release = () => {};
  const waiting = new Promise<unknown>((resolve) => (release = () => resolve(reply)));
  return { handler: () => waiting, release: () => release() };
};

const heading = (s: Awaited<ReturnType<typeof section>>) => s.getByRole('heading', { name: 'Join requests' });

describe.each(ANSWERS)('answering a join request with “$opener”', (answer) => {
  const opener = `${answer.opener} ${ALEX}`;

  it('asks first, with the question focused and nothing sent', async () => {
    const { api, s, button, press } = await open({});
    await press(opener);
    expect(document.activeElement).toBe(s.getByRole('group', { name: answer.question }));
    expect(button(opener).getAttribute('aria-expanded')).toBe('true');
    expect(sent(api, answer.operation)).toEqual([]);
  });

  it('sends nothing after “no”, and returns the focus to the button', async () => {
    const { api, s, button, press } = await open({});
    await press(opener);
    await press(answer.no);
    expect(s.queryByRole('group')).toBeNull();
    expect(document.activeElement).toBe(button(opener));
    expect(sent(api, answer.operation)).toEqual([]);
  });

  it('says what happened after “yes”, and focuses the heading', async () => {
    const { s, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), requests(sam)],
      [answer.operation]: answer.reply,
    });
    await press(opener);
    await press(answer.yes);
    expect((await s.findByRole('status')).textContent).toBe(answer.confirmation);
    await waitFor(() => expect(document.activeElement).toBe(heading(s)));
  });

  it('closes without an answer when the button is double clicked', async () => {
    const { api, s, user, button } = await open({});
    await user.dblClick(button(opener));
    expect(s.queryByRole('group')).toBeNull();
    expect(sent(api, answer.operation)).toEqual([]);
  });

  it('takes no answer from a second Enter', async () => {
    const { api, s, user, button } = await open({});
    button(opener).focus();
    await user.keyboard('{Enter}{Enter}');
    expect(s.getByRole('group', { name: answer.question })).toBeTruthy();
    expect(sent(api, answer.operation)).toEqual([]);
  });

  it('sends one request when “yes” is pressed twice', async () => {
    const reply = held(answer.reply);
    const { api, s, user, button, press } = await open({ [answer.operation]: reply.handler });
    await press(opener);
    await user.dblClick(button(answer.yes));
    expect(sent(api, answer.operation)).toEqual([{ requestId: 'r-1' }]);
    reply.release();
    await s.findByText(answer.confirmation);
  });

  it('shows a failure in that row, and keeps the question', async () => {
    const { s, button, press } = await open({ [answer.operation]: failure('Not authorized') });
    await press(opener);
    await press(answer.yes);
    const alert = await s.findByRole('alert');
    expect(alert.textContent).toContain('Not authorized');
    expect(button(opener).closest('li')!.contains(alert)).toBe(true);
    expect(s.getByRole('group', { name: answer.question })).toBeTruthy();
  });

  it('closes, says why and focuses the heading when the request is already gone', async () => {
    const { s, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), requests(sam)],
      [answer.operation]: failure('Request not found', 'NOT_FOUND'),
    });
    await press(opener);
    await press(answer.yes);
    expect((await s.findByRole('alert')).textContent).toContain(`The request from ${ALEX} is no longer there.`);
    expect(s.queryByRole('group')).toBeNull();
    expect(s.queryByText(ALEX)).toBeNull();
    expect(document.activeElement).toBe(heading(s));
  });
});

describe('questions about join requests', () => {
  const [approve, deny] = ANSWERS;

  it('swaps one question of a request for the other', async () => {
    const { s, press } = await open({});
    await press(`Approve ${ALEX}`);
    await press(`Deny ${ALEX}`);
    expect(s.getAllByRole('group')).toEqual([s.getByRole('group', { name: deny!.question })]);
    expect(document.activeElement).toBe(s.getByRole('group', { name: deny!.question }));
  });

  it('keeps one request’s question open when another’s opens', async () => {
    const { s, button, press } = await open({});
    await press(`Approve ${ALEX}`);
    await press(`Approve ${SAM}`);
    expect(s.getAllByRole('group')).toHaveLength(2);
    expect(button(`Yes, let them in: ${ALEX}`)).not.toBe(button(`Yes, let them in: ${SAM}`));
  });

  it('keeps the pressed button where it was on screen', async () => {
    const { button, press } = await open({});
    await press(`Approve ${ALEX}`);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(button(`Deny ${ALEX}`), 'getBoundingClientRect')
      .mockReturnValueOnce({ top: 300 } as DOMRect)
      .mockReturnValue({ top: 340 } as DOMRect);
    await press(`Deny ${ALEX}`);
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 40);
    vi.restoreAllMocks();
  });

  it('closes the other questions after an answer, so no “yes” can move under a second press', async () => {
    const { s, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), requests(sam)],
      ApproveJoinRequest: approve!.reply,
    });
    await press(`Approve ${SAM}`);
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    await s.findByText(approve!.confirmation);
    expect(s.queryByRole('group')).toBeNull();
  });

  it('sends no other answer while one is on its way', async () => {
    const reply = held(approve!.reply);
    const { api, s, button, press } = await open({ ApproveJoinRequest: reply.handler });
    await press(`Approve ${SAM}`);
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    await press(`Yes, let them in: ${SAM}`);
    expect(sent(api, 'ApproveJoinRequest')).toEqual([{ requestId: 'r-1' }]);
    expect(button(`Deny ${SAM}`).disabled).toBe(false);
    expect(button(`Deny ${SAM}`).getAttribute('aria-disabled')).toBe('true');
    reply.release();
    await s.findByText(approve!.confirmation);
  });

  it('opens and closes nothing while an answer is on its way', async () => {
    const reply = held(approve!.reply);
    const { s, press } = await open({ ApproveJoinRequest: reply.handler });
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    await press(`Approve ${ALEX}`);
    await press(`Deny ${SAM}`);
    expect(s.getAllByRole('group')).toEqual([s.getByRole('group', { name: approve!.question })]);
    reply.release();
    await s.findByText(approve!.confirmation);
  });

  it('sends nothing and keeps the focus while a gone request’s list reloads', async () => {
    const reload = held(requests(sam));
    const { api, s, button, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), reload.handler],
      ApproveJoinRequest: failure('Request not found', 'NOT_FOUND'),
    });
    await press(`Approve ${SAM}`);
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    await waitFor(() => expect(sent(api, 'SettingsJoinRequests')).toHaveLength(2));

    await press(approve!.yes);
    await press(`Yes, let them in: ${SAM}`);
    expect(sent(api, 'ApproveJoinRequest')).toEqual([{ requestId: 'r-1' }]);
    expect(s.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(button(`Yes, let them in: ${SAM}`));
    reload.release();
    await waitFor(() => expect(document.activeElement).toBe(heading(s)));
  });

  it('keeps a gone request and its question when the list fails to reload', async () => {
    const { s, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), failure('Not authorized')],
      ApproveJoinRequest: failure('Request not found', 'NOT_FOUND'),
    });
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    expect((await s.findByRole('alert')).textContent).toContain('Not authorized');
    expect(s.getAllByRole('alert')).toHaveLength(1);
    expect(s.getByRole('group', { name: approve!.question })).toBeTruthy();
  });

  it('scrolls a failure into sight without moving the focus', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    const { s, button, press } = await open({ ApproveJoinRequest: failure('Not authorized') });
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    const alert = await s.findByRole('alert');
    expect(scroll.mock.contexts.some((element) => (element as HTMLElement).contains(alert))).toBe(true);
    expect(document.activeElement).toBe(button(approve!.yes));
    vi.restoreAllMocks();
  });

  it('ignores “yes” just after scrolling to a failure moved the page', async () => {
    let scrollY = 0;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
    const { api, s, press } = await open({ ApproveJoinRequest: failure('Not authorized') });
    await press(`Approve ${SAM}`);
    await press(`Approve ${ALEX}`);
    vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => void (scrollY += 40));
    await press(approve!.yes);
    await s.findByRole('alert');

    await press(`Yes, let them in: ${SAM}`);
    expect(sent(api, 'ApproveJoinRequest')).toHaveLength(1);
    clock.mockReturnValue(500);
    await press(`Yes, let them in: ${SAM}`);
    await waitFor(() => expect(sent(api, 'ApproveJoinRequest')).toHaveLength(2));
    vi.restoreAllMocks();
  });

  it('clears another row’s failure after an answer', async () => {
    const { s, press } = await open({
      SettingsJoinRequests: [requests(alex, sam), requests(sam)],
      ApproveJoinRequest: [failure('Not authorized'), approve!.reply],
    });
    await press(`Approve ${SAM}`);
    await press(`Yes, let them in: ${SAM}`);
    await s.findByRole('alert');
    await press(`Approve ${ALEX}`);
    await press(approve!.yes);
    await s.findByText(approve!.confirmation);
    expect(s.queryByRole('alert')).toBeNull();
  });

  it('keeps the focus on the page when a reload takes the request being asked about', async () => {
    const { api, s, press } = await open({ SettingsJoinRequests: [requests(alex, sam), requests(sam)] });
    await press(`Approve ${ALEX}`);
    await act(() => api.client.refetchQueries({ include: 'active' }));
    await waitFor(() => expect(s.queryByRole('group')).toBeNull());
    expect(document.activeElement).toBe(heading(s));
  });
});
