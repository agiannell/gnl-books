import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureOutput } from '../../core/test/capturedOutput';
import { createOriginCheck, READ_TIMEOUT_MS, REFRESH_INTERVAL_MS } from '../src/origin';

let output: ReturnType<typeof captureOutput>;
beforeEach(() => {
  vi.useFakeTimers();
  output = captureOutput();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const reader = (...values: string[]) => vi.fn<(signal: AbortSignal) => Promise<string[]>>().mockResolvedValue(values);
const aMinuteLater = () => vi.advanceTimersByTime(REFRESH_INTERVAL_MS);

describe('createOriginCheck', () => {
  it('accepts the current value', async () => {
    await expect(createOriginCheck(reader('current', 'previous'))('current')).resolves.toBe(true);
  });

  it('accepts the previous value', async () => {
    await expect(createOriginCheck(reader('current', 'previous'))('previous')).resolves.toBe(true);
  });

  it.each([
    ['another value of the same length', 'currenX'],
    ['a longer value', 'current1'],
    ['a shorter value', 'curren'],
    ['the right value sent twice', 'current,current'],
  ])('refuses %s', async (_name, header) => {
    await expect(createOriginCheck(reader('current'))(header)).resolves.toBe(false);
  });

  it.each([
    ['a missing header', undefined],
    ['an empty header', ''],
  ])('refuses %s without reading the secret', async (_name, header) => {
    const read = reader('current');
    await expect(createOriginCheck(read)(header)).resolves.toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads the secret once while the header matches', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('current');
    aMinuteLater();
    await isFromSite('current');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('accepts a changed value once a minute has passed since the last read', async () => {
    const read = reader('old');
    const isFromSite = createOriginCheck(read);
    await isFromSite('old');
    read.mockResolvedValue(['new', 'old']);
    aMinuteLater();
    await expect(isFromSite('new')).resolves.toBe(true);
  });

  it('does not read again within a minute of the last read', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('wrong');
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS - 1);
    await isFromSite('wrong');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads again at most once in each following minute', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('current');
    aMinuteLater();
    await isFromSite('wrong');
    await isFromSite('wrong');
    expect(read).toHaveBeenCalledTimes(2);
    aMinuteLater();
    await isFromSite('wrong');
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('shares the first read between requests that arrive together', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await expect(Promise.all([isFromSite('current'), isFromSite('current')])).resolves.toEqual([true, true]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shares one later read between requests that arrive together', async () => {
    const read = reader('old');
    const isFromSite = createOriginCheck(read);
    await isFromSite('old');
    read.mockResolvedValue(['new', 'old']);
    aMinuteLater();
    await expect(Promise.all([isFromSite('new'), isFromSite('new')])).resolves.toEqual([true, true]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('fails, rather than answering, when the secret has never been read', async () => {
    const read = reader().mockRejectedValue(new Error('denied'));
    await expect(createOriginCheck(read)('anything')).rejects.toThrow('denied');
  });

  it('tries again on the next request when the first read failed', async () => {
    const read = reader('current').mockRejectedValueOnce(new Error('denied'));
    const isFromSite = createOriginCheck(read);
    await expect(isFromSite('current')).rejects.toThrow();
    await expect(isFromSite('current')).resolves.toBe(true);
  });

  it('keeps using the value it has when a later read fails', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('current');
    read.mockRejectedValue(new Error('denied'));
    aMinuteLater();
    await expect(isFromSite('wrong')).resolves.toBe(false);
    await expect(isFromSite('current')).resolves.toBe(true);
  });

  it('logs a failed later read once, however many requests wait on it, and no header', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('current');
    const failure = new Error('denied');
    read.mockRejectedValue(failure);
    aMinuteLater();
    await Promise.all([isFromSite('sent-header'), isFromSite('sent-header')]);
    expect(output.lines()).toMatchObject([
      { level: 'error', event: 'origin_secret_failed', error: { message: 'denied' } },
    ]);
    expect(output.text()).not.toContain('sent-header');
  });

  it('logs nothing for a refused request', async () => {
    await createOriginCheck(reader('current'))('wrong');
    expect(output.text()).toBe('');
  });

  it('gives up on a slow first read and cancels it', async () => {
    const read = reader().mockReturnValue(new Promise(() => {}));
    const failed = expect(createOriginCheck(read)('anything')).rejects.toThrow('not read within');
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    await failed;
    expect(read.mock.calls[0]![0].aborted).toBe(true);
  });

  it('refuses a wrong header after the time limit when a later read is slow', async () => {
    const read = reader('current');
    const isFromSite = createOriginCheck(read);
    await isFromSite('current');
    read.mockReturnValue(new Promise(() => {}));
    aMinuteLater();
    const refused = expect(isFromSite('wrong')).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    await refused;
  });
});
