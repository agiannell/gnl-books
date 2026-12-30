import { graphql, type ExecutionResult } from 'graphql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooManyJoinRequestsError, type Db } from '@gnl-books/core';

const { requestToJoin } = vi.hoisted(() => ({ requestToJoin: vi.fn() }));
vi.mock('@gnl-books/core', async () => {
  const actual = await vi.importActual<typeof import('@gnl-books/core')>('@gnl-books/core');
  return { ...actual, requestToJoin };
});

import type { Context } from '../src/context';
import { schema } from '../src/schema';

const verifiedEmail = vi.fn<() => Promise<string | null>>();

const ask = (parentEmail = 'parent@example.test') =>
  graphql({
    schema,
    source: `mutation { requestToJoin(parentEmail: "${parentEmail}") }`,
    contextValue: { db: {} as Db, cognitoSub: 'sub-123', familyId: null, verifiedEmail } as unknown as Context,
  });

const after = <T>(milliseconds: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), milliseconds));

function watch(answer: Promise<ExecutionResult>) {
  const watched = { answered: false, answer };
  void answer.then(() => (watched.answered = true));
  return watched;
}

async function answerAt(milliseconds: number, answer: Promise<ExecutionResult>) {
  const watched = watch(answer);
  await vi.advanceTimersByTimeAsync(milliseconds - 1);
  expect(watched.answered).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(watched.answered).toBe(true);
  return answer;
}

beforeEach(() => {
  vi.useFakeTimers();
  requestToJoin.mockReset().mockResolvedValue(undefined);
  verifiedEmail.mockReset().mockResolvedValue('caller@example.test');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('how long requestToJoin takes to answer', () => {
  // Core resolves alike whether it recorded the request or ignored it.
  it('answers true after one second', async () => {
    const result = await answerAt(1000, ask());

    expect(result).toEqual({ data: { requestToJoin: true } });
  });

  it('reports the daily limit after one second', async () => {
    requestToJoin.mockRejectedValue(new TooManyJoinRequestsError());

    const result = await answerAt(1000, ask());

    expect(result.errors?.[0]?.extensions?.code).toBe('LIMIT_REACHED');
  });

  it('reports an unverified email after one second', async () => {
    verifiedEmail.mockResolvedValue(null);

    const result = await answerAt(1000, ask());

    expect(result.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });

  it('passes on an unexpected error from recording the request, unchanged, after one second', async () => {
    const failure = new Error('connection lost');
    requestToJoin.mockRejectedValue(failure);

    const result = await answerAt(1000, ask());

    expect(result.errors?.[0]?.originalError).toBe(failure);
  });

  it('passes on an unexpected error from looking up the caller’s email, unchanged, after one second', async () => {
    const failure = new Error('Cognito is down');
    verifiedEmail.mockRejectedValue(failure);

    const result = await answerAt(1000, ask());

    expect(result.errors?.[0]?.originalError).toBe(failure);
  });

  it('leaves no rejection unhandled while it waits', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    requestToJoin.mockRejectedValue(new Error('connection lost'));

    try {
      await answerAt(1000, ask());
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
  });

  it('counts the time the work takes as part of the second', async () => {
    verifiedEmail.mockImplementation(() => after(600, 'caller@example.test'));
    requestToJoin.mockImplementation(() => after(300, undefined));

    const result = await answerAt(1000, ask());

    expect(result.data).toEqual({ requestToJoin: true });
  });

  it('adds no delay to work that takes longer than a second', async () => {
    requestToJoin.mockImplementation(() => after(1500, undefined));

    const result = await answerAt(1500, ask());

    expect(result.data).toEqual({ requestToJoin: true });
  });

  it('answers a badly typed email at once', async () => {
    const watched = watch(ask('no-at-sign'));

    await vi.advanceTimersByTimeAsync(0);

    expect(watched.answered).toBe(true);
    expect((await watched.answer).errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });
});
