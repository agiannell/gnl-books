import { ApolloProvider } from '@apollo/client/react';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import type { MoveMade } from '../src/moveMade.ts';
import { useUndo } from '../src/useUndo.ts';
import { fakeApi } from './fakeApi.ts';

const state = { dateStarted: null, dateRead: null, currentPage: null, currentPercent: null, reads: [] };
const made: MoveMade = {
  entryId: 'e-1',
  before: { ...state, shelf: 'TO_READ' },
  after: { ...state, shelf: 'CURRENTLY_READING' },
};

describe('useUndo', () => {
  const sendThenReplace = async (worked: boolean, replace: (undo: ReturnType<typeof useUndo>) => void) => {
    const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: fakeApi({}).fetch });
    let answer: (worked: boolean) => void = () => {};
    const run = () => new Promise<boolean>((resolve) => (answer = resolve));
    const { result } = renderHook(() => useUndo('p-2', run), {
      wrapper: ({ children }: { children: ReactNode }) => <ApolloProvider client={client}>{children}</ApolloProvider>,
    });
    act(() => result.current.offerUndo(made, 0));
    let sent: Promise<boolean | null> | undefined;
    act(() => void (sent = result.current.undo()));
    act(() => replace(result.current));
    await act(async () => answer(worked));
    return { undo: result.current, outcome: await sent };
  };

  it.each([
    ['worked', true],
    ['failed', false],
  ])('does not bring back a forgotten offer when its undo %s', async (_name, worked) => {
    const { undo, outcome } = await sendThenReplace(worked, (offered) => offered.forget());

    expect(undo).toMatchObject({ offered: false, available: false, undone: null });
    expect(outcome).toBeNull();
  });

  it.each([
    ['worked', true],
    ['failed', false],
  ])('leaves a newer offer as it is when the older undo %s', async (_name, worked) => {
    const { undo, outcome } = await sendThenReplace(worked, (offered) => offered.offerUndo({ ...made }, 0));

    expect(undo).toMatchObject({ available: true, undoing: false, undone: null });
    expect(outcome).toBeNull();
  });
});
