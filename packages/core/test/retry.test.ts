import { describe, expect, it, vi } from 'vitest';
import { runAsRequest } from '../src/log';
import { isRetryable, withRetry } from '../src/retry';
import { captureOutput } from './capturedOutput';

const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });
const conflict = () => pgError('OC000', 'change conflicts with another transaction, please retry');
const schemaChanged = () => pgError('OC001', 'schema has been updated by another transaction, please retry');

// No real waiting, and no jitter, so delays are exactly the ceiling.
const fast = { sleep: async (_ms: number) => {}, random: () => 1 };

describe('isRetryable', () => {
  it('retries OC000, OC001 and SQLSTATE 40001', () => {
    expect(isRetryable(conflict())).toBe(true);
    expect(isRetryable(schemaChanged())).toBe(true);
    expect(isRetryable(pgError('40001', 'could not serialize access'))).toBe(true);
  });

  it('does not retry unrelated errors', () => {
    expect(isRetryable(pgError('23505', 'duplicate key value'))).toBe(false);
    expect(isRetryable(new Error('boom'))).toBe(false);
    expect(isRetryable(undefined)).toBe(false);
    expect(isRetryable('OC000')).toBe(false);
  });
});

describe('withRetry', () => {
  it('returns the result without retrying when nothing fails', async () => {
    const fn = vi.fn(async () => 'ok');
    await expect(withRetry(fn, fast)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('recovers after transient conflicts', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(conflict())
      .mockRejectedValueOnce(schemaChanged())
      .mockResolvedValue('ok');
    await expect(withRetry(fn, fast)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('rethrows a non-retryable error immediately', async () => {
    const err = pgError('23505', 'duplicate key value');
    const fn = vi.fn(async () => {
      throw err;
    });
    await expect(withRetry(fn, fast)).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up after maxAttempts and throws the last conflict', async () => {
    const fn = vi.fn(async () => {
      throw conflict();
    });
    await expect(withRetry(fn, { ...fast, maxAttempts: 3 })).rejects.toMatchObject({ code: 'OC000' });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('backs off exponentially up to the cap', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const fn = vi.fn(async () => {
      throw conflict();
    });
    await expect(
      withRetry(fn, { sleep, random: () => 1, maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 300 }),
    ).rejects.toThrow();
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200, 300, 300]);
  });

  it('logs each retry with the number of the attempt that conflicted', async () => {
    const output = captureOutput();
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(conflict())
      .mockRejectedValueOnce(schemaChanged())
      .mockResolvedValue('ok');
    await runAsRequest('request-1', () => withRetry(fn, fast));
    expect(output.lines()).toMatchObject([
      { level: 'warn', event: 'db_retry', requestId: 'request-1', attempt: 1, error: { code: 'OC000' } },
      { level: 'warn', event: 'db_retry', requestId: 'request-1', attempt: 2, error: { code: 'OC001' } },
    ]);
    output.restore();
  });

  it('logs that it gave up', async () => {
    const output = captureOutput();
    const fn = vi.fn(async () => {
      throw conflict();
    });
    await expect(withRetry(fn, { ...fast, maxAttempts: 2 })).rejects.toThrow();
    expect(output.lines()).toMatchObject([
      { event: 'db_retry', attempt: 1 },
      { level: 'warn', event: 'db_retry_exhausted', attempt: 2, error: { code: 'OC000' } },
    ]);
    output.restore();
  });

  it('logs nothing for an error it does not retry', async () => {
    const output = captureOutput();
    const fn = vi.fn(async () => {
      throw pgError('23505', 'duplicate key value');
    });
    await expect(withRetry(fn, fast)).rejects.toThrow();
    expect(output.text()).toBe('');
    output.restore();
  });

  it('applies jitter within the ceiling', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(conflict())
      .mockResolvedValue('ok');
    await withRetry(fn, { sleep, random: () => 0.5, baseDelayMs: 100 });
    expect(sleep).toHaveBeenCalledWith(50);
  });
});
