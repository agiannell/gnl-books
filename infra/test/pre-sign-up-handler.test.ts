import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const destroy = vi.fn(async () => {});
const createDb = vi.fn((_config: unknown) => ({ destroy }));
const takeSignUpPlace = vi.fn(async (_db: unknown) => true);

vi.mock('@gnl-books/core', () => ({
  createDb: (config: unknown) => createDb(config),
  takeSignUpPlace: (db: unknown) => takeSignUpPlace(db),
}));

import { handler, HOUR_FULL_MESSAGE, UNAVAILABLE_MESSAGE } from '../lambda/preSignUp';
import { HOUR_FULL_LOG_LINE } from '../lambda/preSignUpLogLines';

const EMAIL = 'someone@example.com';

const eventFrom = (triggerSource: PreSignUpTriggerEvent['triggerSource']) =>
  ({
    triggerSource,
    userName: 'a-user',
    request: { userAttributes: { email: EMAIL } },
    response: { autoConfirmUser: false, autoVerifyEmail: false, autoVerifyPhone: false },
  }) as unknown as PreSignUpTriggerEvent;

describe('pre sign-up handler', () => {
  beforeEach(() => {
    vi.stubEnv('DSQL_ENDPOINT', 'abc.dsql.us-west-2.on.aws');
    vi.stubEnv('DSQL_USER', 'sign_up_role');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetAllMocks();
    createDb.mockImplementation(() => ({ destroy }));
    destroy.mockImplementation(async () => {});
    takeSignUpPlace.mockImplementation(async () => true);
  });

  it('lets a sign-up with a place through, confirming and verifying nothing', async () => {
    const answer = await handler(eventFrom('PreSignUp_SignUp'));

    expect(answer).toEqual(eventFrom('PreSignUp_SignUp'));
    expect(takeSignUpPlace).toHaveBeenCalledTimes(1);
  });

  it('refuses a sign-up with one plain sentence when the hour is full', async () => {
    takeSignUpPlace.mockResolvedValueOnce(false);

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow(
      new Error('Too many people are signing up right now. Please try again in an hour.'),
    );
    expect(HOUR_FULL_MESSAGE).toBe('Too many people are signing up right now. Please try again in an hour.');
  });

  it('logs a full hour in fixed words, with nothing about the person', async () => {
    takeSignUpPlace.mockResolvedValueOnce(false);

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow();

    expect(vi.mocked(console.warn).mock.calls).toEqual([[HOUR_FULL_LOG_LINE]]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('does not log a full hour when the database fails', async () => {
    takeSignUpPlace.mockRejectedValueOnce(new Error('connection refused'));

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow();

    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each(['PreSignUp_AdminCreateUser', 'PreSignUp_ExternalProvider'] as const)(
    'passes %s uncounted, without touching the database',
    async (triggerSource) => {
      await expect(handler(eventFrom(triggerSource))).resolves.toEqual(eventFrom(triggerSource));
      expect(createDb).not.toHaveBeenCalled();
      expect(takeSignUpPlace).not.toHaveBeenCalled();
    },
  );

  it('connects as its own role, with limits on connecting and on each statement, and closes afterwards', async () => {
    await handler(eventFrom('PreSignUp_SignUp'));

    expect(createDb).toHaveBeenCalledWith({
      host: 'abc.dsql.us-west-2.on.aws',
      user: 'sign_up_role',
      max: 1,
      connectTimeoutMillis: 1500,
      queryTimeoutMillis: 1000,
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('refuses with "try again later" when the database fails', async () => {
    takeSignUpPlace.mockRejectedValueOnce(new Error('connection refused'));

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow(UNAVAILABLE_MESSAGE);
    expect(UNAVAILABLE_MESSAGE).toMatch(/try again later/);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('logs the database error without anything about the person', async () => {
    const failure = new Error('connection refused');
    takeSignUpPlace.mockRejectedValueOnce(failure);

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow();

    expect(console.error).toHaveBeenCalledWith('could not count a sign-up', failure);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(EMAIL);
  });

  it('refuses after 2.5 seconds when the database never answers', async () => {
    vi.useFakeTimers();
    takeSignUpPlace.mockReturnValueOnce(new Promise<boolean>(() => {}));
    let refusal: Error | undefined;
    void handler(eventFrom('PreSignUp_SignUp')).catch((error) => (refusal = error));

    await vi.advanceTimersByTimeAsync(2499);
    expect(refusal).toBeUndefined();

    await vi.advanceTimersByTimeAsync(1);
    expect(refusal?.message).toBe(UNAVAILABLE_MESSAGE);
  });

  it('answers without waiting for the connection to close', async () => {
    destroy.mockReturnValueOnce(new Promise<void>(() => {}));

    await expect(handler(eventFrom('PreSignUp_SignUp'))).resolves.toBeDefined();
  });

  it.each(['DSQL_ENDPOINT', 'DSQL_USER'])('refuses with "try again later" without %s', async (name) => {
    vi.stubEnv(name, '');

    await expect(handler(eventFrom('PreSignUp_SignUp'))).rejects.toThrow(UNAVAILABLE_MESSAGE);
    expect(createDb).not.toHaveBeenCalled();
  });
});
