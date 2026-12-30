import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import { routes } from '../src/routes.tsx';
import { dayBox, openDayBox, yearBox } from './dateFields.ts';
import { fakeApi } from './fakeApi.ts';
import { finishReads, TODAY } from './finishReads.ts';
import { shelfItem } from './shelfItem.ts';

const PATH = '/p/p-2/book/b-1';

const read = (id: string, dateRead: string | null = null, dateStarted: string | null = null) => ({
  __typename: 'Read',
  id,
  dateStarted,
  dateRead,
});
type Read = ReturnType<typeof read>;

const entryFields = (shelf: string, reads: Read[], over: Record<string, unknown> = {}) => ({
  __typename: 'ShelfEntry',
  id: 'e-1',
  shelf,
  rating: 4,
  review: 'Loved it',
  dateStarted: null,
  dateRead: reads.find((one) => one.dateRead)?.dateRead ?? null,
  readCount: reads.length,
  currentPage: null,
  currentPercent: null,
  reads,
  ...over,
});

const bookPage = (shelf: string, reads: Read[], over: Record<string, unknown> = {}) => ({
  data: {
    profile: {
      __typename: 'Profile',
      id: 'p-2',
      name: 'Sam',
      entry: {
        ...entryFields(shelf, reads, over),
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
    },
  },
});

const reply = (name: string, shelf: string, reads: Read[], over: Record<string, unknown> = {}) => ({
  data: { [name]: entryFields(shelf, reads, over) },
});
const refusal = (message: string, code = 'BAD_USER_INPUT') => ({ errors: [{ message, extensions: { code } }] });

const renderAt = (path: string, handlers: Parameters<typeof fakeApi>[0]) => {
  const api = fakeApi({ ...finishReads, ...handlers });
  const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
  const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [path] });
  render(
    <ApolloProvider client={client}>
      <ParentSessionProvider session={createParentSession()}>
        <RouterProvider router={router} />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
  return api;
};

const open = async (
  shelf: string,
  reads: Read[],
  handlers: Parameters<typeof fakeApi>[0] = {},
  over: Record<string, unknown> = {},
) => {
  const api = renderAt(PATH, { BookPage: bookPage(shelf, reads, over), ...handlers });
  await screen.findByRole('heading', { name: 'Dog Man' });
  return { api, user: userEvent.setup() };
};

const twice = [read('r-2', '2026-03-05'), read('r-1', '2025-02-14')];
const once = [read('r-1', '2025-02-14')];

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const noButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const region = (name: string) => screen.queryByRole('region', { name });
const summary = () => screen.getByText(/On Sam’s shelf:/).textContent;
const lines = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => item.querySelector('span')!.textContent);
const announced = () => screen.queryAllByRole('status').map((status) => status.textContent);
const sent = (api: ReturnType<typeof fakeApi>, operation: string) =>
  api.calls.flatMap((call, index) => (call.operationName === operation ? [api.variables[index]] : []));
const focused = () => document.activeElement;

describe('a date known only by its year or month', () => {
  it('is shown as given in the list of reads and in the question before removing one', async () => {
    const { user } = await open('READ', [read('r-2', '1998', '1998'), read('r-1', '1997-06')]);

    expect(lines()).toEqual(['Started 1998 · Finished 1998', 'Finished Jun 1997']);

    await user.click(button('Remove the read finished Jun 1997'));
    expect(screen.getByRole('group', { name: 'Remove the read finished Jun 1997?' })).toBeTruthy();
  });

  it('is shown under the title', async () => {
    await open('READ', [read('r-1', '1998-06', '1998')], {}, { dateStarted: '1998' });

    expect(summary()).toBe('On Sam’s shelf: Read · Started 1998 · Finished Jun 1998');
  });

  it('shows in its fields, and saving the other date does not send it', async () => {
    const saved = reply('setReadDates', 'READ', [read('r-1', '1998', '2026-02-01')]);
    const { api, user } = await open('READ', [read('r-1', '1998')], { SetReadDates: saved });
    expect(yearBox('Finish date').value).toBe('1998');

    await user.type(await openDayBox(user, 'Start date'), '2026-02-01');
    await user.click(button('Save dates'));

    await waitFor(() => expect(sent(api, 'SetReadDates')).toEqual([{ readId: 'r-1', dateStarted: '2026-02-01' }]));
  });

  it('can still be cleared', async () => {
    const saved = reply('setReadDates', 'READ', [read('r-1')]);
    const { api, user } = await open('READ', [read('r-1', '1998-06')], { SetReadDates: saved });

    await user.click(button('I don’t remember'));
    await user.click(
      within(screen.getByRole('group', { name: 'Clear the date finished, Jun 1998?' })).getByRole('button', {
        name: 'Clear it',
      }),
    );

    await waitFor(() => expect(sent(api, 'SetReadDates')).toEqual([{ readId: 'r-1', dateRead: null }]));
  });
});

describe('the reads of a book', () => {
  it('are not listed for a book read once, which only offers to add an earlier one', async () => {
    await open('READ', once);

    expect(summary()).toBe('On Sam’s shelf: Read · Finished Feb 14, 2025');
    expect(region('Edit dates')).toBeTruthy();
    expect(within(region('Earlier reads')!).queryByRole('list')).toBeNull();
    expect(button('Add an earlier read')).toBeTruthy();
  });

  it('replace “Edit dates” and the dates under the title for a book read several times', async () => {
    await open('READ', [
      read('r-3', '2026-03-05', '2026-03-01'),
      read('r-2', null, '2025-06-01'),
      read('r-1'),
      read('r-0'),
    ]);

    expect(summary()).toBe('On Sam’s shelf: Read · Read 4 times');
    expect(region('Edit dates')).toBeNull();
    expect(region('Read 4 times')).toBeTruthy();
    expect(lines()).toEqual([
      'Started Mar 1, 2026 · Finished Mar 5, 2026',
      'Started Jun 1, 2025',
      '2 more, dates not known',
    ]);
  });

  it('say that no date is known when none is', async () => {
    await open('READ', [read('r-2'), read('r-1')]);

    expect(lines()).toEqual(['Dates not known']);
  });

  it('are not shown at all before the first one', async () => {
    await open('CURRENTLY_READING', []);

    expect(region('Earlier reads')).toBeNull();
    expect(noButton('Stop reading it again')).toBeNull();
  });

  it('are shown while the book is being read again, along with the date this reading started', async () => {
    await open('CURRENTLY_READING', once, {}, { dateStarted: '2026-12-01' });

    expect(summary()).toBe('On Sam’s shelf: Reading now · Started Dec 1, 2026');
    expect(lines()).toEqual(['Finished Feb 14, 2025']);
    expect(region('Edit dates')).toBeTruthy();
  });

  it('do not pass off an older date as the new one after a finish with no date', async () => {
    const after = [...once, read('r-2')];
    const { api, user } = await open('TO_READ', once, { AddToShelf: reply('addToShelf', 'READ', after) });

    await user.click(within(region('Move to')!).getByRole('button', { name: 'Read' }));
    await user.click(button('A while ago'));

    await waitFor(() => expect(summary()).toBe('On Sam’s shelf: Read · Read 2 times'));
    expect(sent(api, 'AddToShelf')).toHaveLength(1);
  });
});

describe('“Read it again”', () => {
  it('moves the book to Reading now, takes focus to Progress and keeps the reads, rating and review', async () => {
    const { api, user } = await open('READ', once, {
      ReadAgain: reply('readAgain', 'CURRENTLY_READING', once, { dateStarted: TODAY, currentPage: 0 }),
    });

    await user.click(button('Read it again'));

    await waitFor(() => expect(focused()).toBe(screen.getByRole('heading', { name: 'Progress' })));
    expect(sent(api, 'ReadAgain')).toEqual([{ shelfEntryId: 'e-1' }]);
    expect(lines()).toEqual(['Finished Feb 14, 2025']);
    expect(button('4 stars').getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByLabelText('What did you think?') as HTMLTextAreaElement).value).toBe('Loved it');
    expect(announced()).toContain('Moved to Reading now');
  });

  it('shows a refusal in the API’s words and keeps focus on the button', async () => {
    const { user } = await open('READ', once, {
      ReadAgain: refusal('A book can have at most 100 reads', 'LIMIT_REACHED'),
    });

    await user.click(button('Read it again'));

    expect((await screen.findByRole('alert')).textContent).toBe('A book can have at most 100 reads');
    expect(focused()).toBe(button('Read it again'));
  });

  it('can be taken back at once when no page was logged, with focus on “Read it again”', async () => {
    const { api, user } = await open(
      'CURRENTLY_READING',
      once,
      { StopReadingAgain: reply('stopReadingAgain', 'READ', once) },
      { currentPage: 0 },
    );

    await user.click(button('Stop reading it again'));

    await waitFor(() => expect(focused()).toBe(button('Read it again')));
    expect(sent(api, 'StopReadingAgain')).toEqual([{ shelfEntryId: 'e-1' }]);
    expect(announced()).toContain('Moved back to Read');
  });

  it('asks before it is taken back once a page was logged', async () => {
    const { api, user } = await open(
      'CURRENTLY_READING',
      once,
      { StopReadingAgain: reply('stopReadingAgain', 'READ', once) },
      { currentPage: 30 },
    );

    await user.click(button('Stop reading it again'));

    expect(screen.getByText('Stop reading it again? It goes back to Read, with its earlier reads.')).toBeTruthy();
    expect(focused()).toBe(screen.getByRole('group', { name: /^Stop reading it again\?/ }));
    expect(sent(api, 'StopReadingAgain')).toEqual([]);
    await user.click(button('Stop'));
    await waitFor(() => expect(focused()).toBe(button('Read it again')));
  });

  it('only opens and closes the question on a double click', async () => {
    const { api, user } = await open('CURRENTLY_READING', once, {}, { currentPage: 30 });

    await user.dblClick(button('Stop reading it again'));

    expect(noButton('Stop')).toBeNull();
    expect(button('Stop reading it again').getAttribute('aria-expanded')).toBe('false');
    expect(sent(api, 'StopReadingAgain')).toEqual([]);
  });

  it('answers nothing on a second Enter', async () => {
    const { api, user } = await open('CURRENTLY_READING', once, {}, { currentPage: 30 });

    button('Stop reading it again').focus();
    await user.keyboard('{Enter}{Enter}');

    expect(focused()).toBe(screen.getByRole('group', { name: /^Stop reading it again\?/ }));
    expect(sent(api, 'StopReadingAgain')).toEqual([]);
  });

  it('is left as it was on “Keep reading”', async () => {
    const { user } = await open('CURRENTLY_READING', once, {}, { currentPage: 30 });

    await user.click(button('Stop reading it again'));
    await user.click(button('Keep reading'));

    expect(noButton('Stop')).toBeNull();
    expect(focused()).toBe(button('Stop reading it again'));
  });

  it('does not bring back the card for the last finish', async () => {
    const reads = [read('r-2', TODAY), ...once];
    const { user } = await open('CURRENTLY_READING', once, {
      FinishBook: reply('finishBook', 'READ', reads),
      ReadAgain: reply('readAgain', 'CURRENTLY_READING', reads),
      StopReadingAgain: reply('stopReadingAgain', 'READ', reads),
    });
    await user.click(button('I finished it'));
    await screen.findByRole('heading', { name: /^You finished Dog Man ?!$/ });

    await user.click(button('Read it again'));
    await user.click(await screen.findByRole('button', { name: 'Stop reading it again' }));

    await screen.findByRole('button', { name: 'Read it again' });
    expect(screen.queryByRole('heading', { name: /^You finished/ })).toBeNull();
  });
});

describe('adding an earlier read', () => {
  it('asks when, without “Just now”, and sends the date picked', async () => {
    const reads = [...once, read('r-0', '2024-01-02')];
    const { api, user } = await open('READ', once, { AddRead: reply('addRead', 'READ', reads) });

    await user.click(button('Add an earlier read'));
    expect(noButton('Just now')).toBeNull();
    await user.click(button('Pick a date'));
    await user.type(await openDayBox(user, 'Finish date', region('Earlier reads')!), '2024-01-02');
    await user.click(within(region('Earlier reads')!).getByRole('button', { name: 'Save' }));

    await screen.findByRole('region', { name: 'Read 2 times' });
    expect(sent(api, 'AddRead')).toEqual([{ shelfEntryId: 'e-1', dateRead: '2024-01-02' }]);
    await waitFor(() => expect(announced()).toContain('Read 2 times'));
    expect(focused()).toBe(button('Add an earlier read'));
  });

  it('can be done several times in a row', async () => {
    const two = [...once, read('r-0')];
    const { api, user } = await open('READ', once, {
      AddRead: [reply('addRead', 'READ', two), reply('addRead', 'READ', [...two, read('r-00')])],
    });

    for (const count of [2, 3]) {
      await user.click(button('Add an earlier read'));
      await user.click(button('A while ago'));
      await screen.findByRole('region', { name: `Read ${count} times` });
      await waitFor(() => expect(focused()).toBe(button('Add an earlier read')));
    }

    expect(sent(api, 'AddRead')).toEqual([{ shelfEntryId: 'e-1' }, { shelfEntryId: 'e-1' }]);
    expect(lines()).toEqual(['Finished Feb 14, 2025', '2 more, dates not known']);
  });

  it('shows a refusal next to the button, which keeps focus', async () => {
    const { user } = await open('READ', once, {
      AddRead: refusal('A book can have at most 100 reads', 'LIMIT_REACHED'),
    });

    await user.click(button('Add an earlier read'));
    await user.click(button('A while ago'));

    const alert = await within(region('Earlier reads')!).findByRole('alert');
    expect(alert.textContent).toBe('A book can have at most 100 reads');
    expect(focused()).toBe(button('Add an earlier read'));
  });

  it('is left alone on cancel', async () => {
    const { api, user } = await open('READ', once);

    await user.click(button('Add an earlier read'));
    await user.click(button('Cancel'));

    expect(focused()).toBe(button('Add an earlier read'));
    expect(sent(api, 'AddRead')).toEqual([]);
  });
});

describe('correcting a read', () => {
  const change = 'Change dates of the read finished Mar 5, 2026';

  it('saves only that read’s dates, and leaves it where it was until done', async () => {
    const moved = [read('r-1', '2025-02-14'), read('r-2', '2024-03-05')];
    const { api, user } = await open('READ', twice, { SetReadDates: reply('setReadDates', 'READ', moved) });

    await user.click(button(change));
    const input = dayBox('Finish date');
    expect(focused()).toBe(input);
    await user.clear(input);
    await user.type(input, '2024-03-05');
    await user.click(button('Save dates'));

    await waitFor(() => expect(lines()).toEqual(['Finished Mar 5, 2024', 'Finished Feb 14, 2025']));
    expect(sent(api, 'SetReadDates')).toEqual([{ readId: 'r-2', dateRead: '2024-03-05' }]);
    await user.click(button('Done'));
    expect(lines()).toEqual(['Finished Feb 14, 2025', 'Finished Mar 5, 2024']);
    expect(focused()).toBe(button('Change dates of the read finished Mar 5, 2024'));
  });

  it('does not show an older date in the box after the latest one is cleared', async () => {
    const cleared = [read('r-1', '2025-02-14'), read('r-2')];
    const { user } = await open('READ', twice, { SetReadDates: reply('setReadDates', 'READ', cleared) });

    await user.click(button(change));
    await user.click(button('I don’t remember'));
    await user.click(button('Clear it'));

    await waitFor(() => expect(lines()).toEqual(['Date not known', 'Finished Feb 14, 2025']));
    expect(yearBox('Finish date').value).toBe('');
    await user.click(button('Done'));
    expect(lines()).toEqual(['Finished Feb 14, 2025', '1 more, date not known']);
    expect(focused()).toBe(button('Add a date'));
  });

  it('asks before clearing an earlier read’s date, and returns to the button on “Keep it”', async () => {
    const { api, user } = await open('READ', twice);

    await user.click(button(change));
    await user.click(button('I don’t remember'));
    expect(screen.getByRole('group', { name: 'Clear the date finished, Mar 5, 2026?' })).toBeTruthy();
    await user.click(button('Keep it'));

    expect(focused()).toBe(button('I don’t remember'));
    expect(sent(api, 'SetReadDates')).toEqual([]);
  });

  it('adds a date to one of the reads that have none', async () => {
    const { api, user } = await open('READ', [...once, read('r-0'), read('r-00')], {
      SetReadDates: reply('setReadDates', 'READ', [...once, read('r-0', '2020-01-01'), read('r-00')]),
    });

    await user.click(button('Add a date'));
    await user.type(await openDayBox(user, 'Finish date'), '2020-01-01');
    await user.click(button('Save dates'));

    await waitFor(() =>
      expect(lines()).toEqual(['Finished Feb 14, 2025', 'Finished Jan 1, 2020', '1 more, date not known']),
    );
    expect(sent(api, 'SetReadDates')).toEqual([{ readId: 'r-0', dateRead: '2020-01-01' }]);
  });

  it('shows a refusal in the API’s words and keeps what was typed', async () => {
    const { user } = await open('READ', twice, {
      SetReadDates: refusal('A book cannot be finished on a day that has not happened yet'),
    });

    await user.click(button(change));
    const input = dayBox('Finish date');
    await user.clear(input);
    await user.type(input, '2999-01-01');
    await user.click(button('Save dates'));

    expect((await screen.findByRole('alert')).textContent).toContain('has not happened yet');
    expect(input.value).toBe('2999-01-01');
    expect(focused()).toBe(input);
  });
});

describe('removing a read', () => {
  const remove = 'Remove the read finished Mar 5, 2026';

  it('asks first, naming the date, and changes nothing on “Keep it”', async () => {
    const { api, user } = await open('READ', twice);

    await user.click(button(remove));
    expect(screen.getByText('Remove the read finished Mar 5, 2026?')).toBeTruthy();
    expect(focused()).toBe(screen.getByRole('group', { name: 'Remove the read finished Mar 5, 2026?' }));
    await user.click(button('Keep it'));

    expect(focused()).toBe(button(remove));
    expect(sent(api, 'RemoveRead')).toEqual([]);
  });

  it('only opens and closes the question on a double click', async () => {
    const { api, user } = await open('READ', twice);

    await user.dblClick(button(remove));

    expect(noButton('Remove it')).toBeNull();
    expect(button(remove).getAttribute('aria-expanded')).toBe('false');
    expect(sent(api, 'RemoveRead')).toEqual([]);
  });

  it('answers nothing on a second Enter', async () => {
    const { api, user } = await open('READ', twice);

    button(remove).focus();
    await user.keyboard('{Enter}{Enter}');

    expect(focused()).toBe(screen.getByRole('group', { name: 'Remove the read finished Mar 5, 2026?' }));
    expect(sent(api, 'RemoveRead')).toEqual([]);
  });

  const other = 'Remove the read finished Feb 14, 2025';
  const questions = () => screen.queryAllByRole('group', { name: /^Remove the read/ });

  it('keeps one read’s question open when another’s is opened', async () => {
    const { user } = await open('READ', twice);

    await user.click(button(remove));
    await user.click(button(other));

    expect(questions()).toHaveLength(2);
  });

  it('leaves the other question open when one is answered', async () => {
    const { user } = await open('READ', twice);

    await user.click(button(remove));
    await user.click(button(other));
    await user.click(screen.getAllByRole('button', { name: 'Keep it' })[1]!);

    expect(questions()).toEqual([screen.getByRole('group', { name: 'Remove the read finished Mar 5, 2026?' })]);
  });

  it('keeps a refusal on another line when asking about a read, so no button moves', async () => {
    const { user } = await open('READ', twice, { RemoveRead: refusal('Read not found', 'NOT_FOUND') });
    await user.click(button(remove));
    await user.click(button('Remove it'));
    await screen.findByRole('alert');

    await user.click(button(other));
    await user.click(button(other));

    expect(screen.getByRole('alert').textContent).toBe('Read not found');
  });

  it.each([
    ['two reads', twice, [twice[0]!]],
    ['three reads', [...twice, read('r-0', '2024-01-01')], [twice[0]!, read('r-0', '2024-01-01')]],
  ])('clears a refusal once another read of %s is removed', async (_name, before, after) => {
    const { user } = await open('READ', before, {
      RemoveRead: [refusal('Read not found', 'NOT_FOUND'), reply('removeRead', 'READ', after)],
    });
    await user.click(button(remove));
    await user.click(button('Remove it'));
    await screen.findByRole('alert');

    await user.click(button(other));
    await user.click(screen.getAllByRole('button', { name: 'Remove it' })[1]!);

    await waitFor(() => expect(noButton(other)).toBeNull());
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('does not bring back a date form after the list of reads has gone', async () => {
    const { user } = await open('READ', twice, {
      RemoveRead: reply('removeRead', 'READ', once),
      ReadAgain: reply('readAgain', 'CURRENTLY_READING', once),
    });
    await user.click(button('Change dates of the read finished Feb 14, 2025'));
    await user.click(button(remove));
    await user.click(button('Remove it'));
    await waitFor(() => expect(within(region('Earlier reads')!).queryByRole('list')).toBeNull());

    await user.click(button('Read it again'));

    await waitFor(() => expect(button(other)).toBeTruthy());
    expect(noButton('Done')).toBeNull();
  });

  it('keeps a date form open when asking about another read, so no button moves', async () => {
    const { user } = await open('READ', twice);
    await user.click(button('Change dates of the read finished Mar 5, 2026'));

    await user.click(button('Remove the read finished Feb 14, 2025'));

    expect(button('Done')).toBeTruthy();
  });

  it('leaves a book with one read looking as such a book does, with focus nearby', async () => {
    const { api, user } = await open('READ', twice, {
      RemoveRead: reply('removeRead', 'READ', once),
      AddToShelf: reply('addToShelf', 'TO_READ', []),
    });

    await user.click(button(remove));
    await user.click(button('Remove it'));

    await waitFor(() => expect(focused()).toBe(button('Add an earlier read')));
    expect(sent(api, 'RemoveRead')).toEqual([
      { readId: 'r-2', seenDates: { dateStarted: null, dateRead: '2026-03-05' } },
    ]);
    expect(summary()).toBe('On Sam’s shelf: Read · Finished Feb 14, 2025');
    expect(within(region('Earlier reads')!).queryByRole('list')).toBeNull();
    expect(announced()).toContain('Read removed. Read once');

    await user.click(button('Want to read'));
    expect(screen.getByText(/Move it from Read to Want to read\?/)).toBeTruthy();
  });

  it('can remove one of the reads with no date', async () => {
    const { api, user } = await open('READ', [...once, read('r-0'), read('r-00')], {
      RemoveRead: reply('removeRead', 'READ', [...once, read('r-00')]),
    });

    await user.click(button('Remove one'));
    expect(screen.getByText('Remove one of the reads with no date?')).toBeTruthy();
    await user.click(button('Remove it'));

    await waitFor(() => expect(lines()).toEqual(['Finished Feb 14, 2025', '1 more, date not known']));
    expect(sent(api, 'RemoveRead')).toEqual([{ readId: 'r-0', seenDates: { dateStarted: null, dateRead: null } }]);
  });

  it('keeps a book being read again on Reading now when its last read goes, with focus on “Move to”', async () => {
    const { user } = await open('CURRENTLY_READING', once, {
      RemoveRead: reply('removeRead', 'CURRENTLY_READING', []),
    });

    await user.click(button('Remove the read finished Feb 14, 2025'));
    await user.click(button('Remove it'));

    await waitFor(() => expect(region('Earlier reads')).toBeNull());
    await waitFor(() => expect(focused()).toBe(screen.getByRole('heading', { name: 'Move to' })));
    expect(summary()).toBe('On Sam’s shelf: Reading now');
    expect(noButton('Stop reading it again')).toBeNull();
    expect(announced()).toContain('Read removed');
  });

  it('keeps the page up when the other read turns out to be removed already', async () => {
    const { user } = await open('CURRENTLY_READING', twice, {
      RemoveRead: reply('removeRead', 'CURRENTLY_READING', []),
    });

    await user.click(button('Remove the read finished Feb 14, 2025'));
    await user.click(button('Remove it'));

    await waitFor(() => expect(region('Earlier reads')).toBeNull());
    expect(summary()).toBe('On Sam’s shelf: Reading now');
  });

  it('keeps the question and focus when refused', async () => {
    const { user } = await open('READ', twice, { RemoveRead: refusal('Read not found', 'NOT_FOUND') });

    await user.click(button(remove));
    await user.click(button('Remove it'));

    expect((await screen.findByRole('alert')).textContent).toBe('Read not found');
    expect(focused()).toBe(button('Remove it'));
  });
});

describe('moving a book read several times off Read', () => {
  const notice = 'It has been read 2 times, so it stays on Read.';

  it.each(['Want to read', 'Reading now'])('does not move it to %s, and says why', async (shelf) => {
    const { api, user } = await open('READ', twice);

    await user.click(button(shelf));

    expect(screen.getByText(notice)).toBeTruthy();
    expect(focused()).toBe(button('Show the reads'));
    expect(sent(api, 'AddToShelf')).toEqual([]);
  });

  it('offers the list of reads', async () => {
    const { user } = await open('READ', twice);

    await user.click(button('Want to read'));
    await user.click(button('Show the reads'));

    expect(focused()).toBe(screen.getByRole('list'));
  });

  it('offers to read it again', async () => {
    const { api, user } = await open('READ', twice, { ReadAgain: reply('readAgain', 'CURRENTLY_READING', twice) });

    await user.click(button('Reading now'));
    await user.click(within(region('Move to')!).getByRole('button', { name: 'Read it again' }));

    await waitFor(() => expect(focused()).toBe(screen.getByRole('heading', { name: 'Progress' })));
    expect(screen.queryByText(notice)).toBeNull();
    expect(sent(api, 'AddToShelf')).toEqual([]);
  });

  it('can be cancelled', async () => {
    const { user } = await open('READ', twice);

    await user.click(button('Want to read'));
    await user.click(button('Cancel'));

    expect(screen.queryByText(notice)).toBeNull();
    expect(focused()).toBe(button('Want to read'));
  });

  describe('from the search page', () => {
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
    const shelf = {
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
              readCount: 2,
              reads: twice,
              book: { __typename: 'Book', id: 'b-1', sourceId: 's-1' },
            },
          ],
        },
      },
    };
    const search = async () => {
      const api = renderAt('/p/p-2/search', { SearchShelf: shelf, SearchBooks: { data: { searchBooks: [hit] } } });
      const user = userEvent.setup();
      await user.type(screen.getByLabelText(/title, author or isbn/i), 'dog');
      await user.click(button('Search'));
      await screen.findByText('Dog Man');
      return { api, user };
    };

    it.each(['Want to read', 'Reading now'])('does not move it to %s, and links to the book’s page', async (name) => {
      const { api, user } = await search();

      await user.click(button(name));

      expect(screen.getByText(notice)).toBeTruthy();
      const link = screen.getByRole('link', { name: 'Open the book' });
      expect(link.getAttribute('href')).toBe(PATH);
      expect(focused()).toBe(link);
      expect(sent(api, 'ImportBook')).toEqual([]);
      expect(sent(api, 'AddToShelf')).toEqual([]);
    });

    it('can be cancelled', async () => {
      const { user } = await search();

      await user.click(button('Want to read'));
      await user.click(button('Cancel'));

      expect(screen.queryByText(notice)).toBeNull();
      expect(focused()).toBe(button('Want to read'));
    });
  });
});

describe('the shelves', () => {
  const show = async (...shelf: ReturnType<typeof shelfItem>[]) => {
    renderAt('/p/p-2', {
      ProfilePage: {
        data: {
          family: { __typename: 'Family', id: 'f-1', today: TODAY },
          profile: {
            __typename: 'Profile',
            id: 'p-2',
            name: 'Sam',
            emoji: null,
            color: null,
            goal: null,
            shelf: shelf.map((item) => ({
              __typename: 'ShelfEntry',
              ...item,
              book: { __typename: 'Book', ...item.book },
            })),
          },
        },
      },
    });
    await screen.findByRole('link', { name: shelf[0]!.book.title });
  };

  it('count the reads of a book read more than once, in place of its date', async () => {
    await show(shelfItem({ shelf: 'READ', dateRead: '2026-03-05', readCount: 3 }));

    expect(screen.getByText('Read 3 times')).toBeTruthy();
    expect(screen.queryByText(/Finished/)).toBeNull();
  });

  it('show the date of a book read once', async () => {
    await show(shelfItem({ shelf: 'READ', dateRead: '2026-03-05', readCount: 1 }));

    expect(screen.getByText('Finished Mar 5, 2026')).toBeTruthy();
  });

  it('say which book is being read again', async () => {
    await show(shelfItem({ shelf: 'CURRENTLY_READING', readCount: 1 }), shelfItem({ shelf: 'CURRENTLY_READING' }));

    expect(screen.getAllByText('Reading again')).toHaveLength(1);
  });
});

describe('the reader’s goal', () => {
  const goalsAfter = async (
    act: (user: ReturnType<typeof userEvent.setup>) => Promise<unknown>,
    handlers: Record<string, unknown>,
  ) => {
    const api = fakeApi({ BookPage: bookPage('READ', twice), ...handlers });
    const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
    const goal = { __typename: 'ReadingGoal', year: 2026, target: 5, booksRead: 1 };
    client.cache.restore({ 'Profile:p-2': { __typename: 'Profile', id: 'p-2', goal } });
    const router = createMemoryRouter(routes[0]!.children!, { initialEntries: [PATH] });
    render(
      <ApolloProvider client={client}>
        <ParentSessionProvider session={createParentSession()}>
          <RouterProvider router={router} />
        </ParentSessionProvider>
      </ApolloProvider>,
    );
    await screen.findByRole('heading', { name: 'Dog Man' });
    expect(cachedProfile()).toContain('goal');
    await act(userEvent.setup());
    function cachedProfile() {
      return Object.keys((client.cache.extract() as Record<string, object>)['Profile:p-2']!);
    }
    return cachedProfile;
  };

  it('is asked for again after a read is added', async () => {
    const cached = await goalsAfter(
      async (user) => {
        await user.click(button('Add an earlier read'));
        await user.click(button('A while ago'));
      },
      { AddRead: reply('addRead', 'READ', [...twice, read('r-0')]) },
    );

    await waitFor(() => expect(cached()).not.toContain('goal'));
  });

  it('is asked for again after a read’s finish date changes', async () => {
    const cached = await goalsAfter(
      async (user) => {
        await user.click(button('Change dates of the read finished Mar 5, 2026'));
        await user.click(button('I don’t remember'));
        await user.click(button('Clear it'));
      },
      { SetReadDates: reply('setReadDates', 'READ', [read('r-1', '2025-02-14'), read('r-2')]) },
    );

    await waitFor(() => expect(cached()).not.toContain('goal'));
  });

  it('is asked for again after a read is removed', async () => {
    const cached = await goalsAfter(
      async (user) => {
        await user.click(button('Remove the read finished Mar 5, 2026'));
        await user.click(button('Remove it'));
      },
      { RemoveRead: reply('removeRead', 'READ', once) },
    );

    await waitFor(() => expect(cached()).not.toContain('goal'));
  });
});
