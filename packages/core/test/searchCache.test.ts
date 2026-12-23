import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheSearches, SEARCH_CACHE_MAX_ENTRIES, SEARCH_CACHE_TTL_MS } from '../src/books/searchCache';
import type { BookSearchResult } from '../src/books/types';

const book = (title: string): BookSearchResult => ({ sourceId: title, title, authors: [] });

function setup() {
  const search = vi.fn(async (query: string, _options?: { limit?: number }) => [book(query)]);
  const getById = vi.fn(async (id: string) => book(id));
  return { search, getById, cached: cacheSearches({ name: 'hardcover', search, getById }) };
}

/** A search the test settles by hand. */
function deferred() {
  let resolve!: (results: BookSearchResult[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<BookSearchResult[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('cacheSearches', () => {
  it('answers a repeat from memory, ignoring case and extra spaces', async () => {
    const { search, cached } = setup();
    const first = await cached.search('  Dog   Man ');
    for (const repeat of ['  Dog   Man ', 'dog man', 'DOG MAN', ' dog\t\n man  ']) {
      await expect(cached.search(repeat)).resolves.toEqual(first);
    }
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('sends the source the query and options as given', async () => {
    const { search, cached } = setup();
    await cached.search('  Dog   Man ', { limit: 5 });
    await cached.search('Matilda');
    expect(search.mock.calls).toEqual([
      ['  Dog   Man ', { limit: 5 }],
      ['Matilda', undefined],
    ]);
  });

  it('does not merge queries that differ by an accent, punctuation or a space within a word', async () => {
    const { search, cached } = setup();
    for (const query of ['pokemon', 'pokémon', 'spiderman', 'spider-man', 'spider man']) await cached.search(query);
    expect(search).toHaveBeenCalledTimes(5);
  });

  it('keeps a different limit as a different entry', async () => {
    const { search, cached } = setup();
    for (const options of [undefined, { limit: 5 }, { limit: 10 }]) {
      await cached.search('matilda', options);
      await cached.search('matilda', options);
    }
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('remembers an empty result', async () => {
    const { search, cached } = setup();
    search.mockResolvedValue([]);
    await expect(cached.search('zzz')).resolves.toEqual([]);
    await expect(cached.search('zzz')).resolves.toEqual([]);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('expires a search a fixed time after it was made, however often it is hit', async () => {
    const { search, cached } = setup();
    await cached.search('matilda');
    vi.advanceTimersByTime(SEARCH_CACHE_TTL_MS / 2);
    await cached.search('matilda');
    vi.advanceTimersByTime(SEARCH_CACHE_TTL_MS / 2 - 1);
    await cached.search('matilda');
    expect(search).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    await cached.search('matilda');
    await cached.search('matilda');
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('drops the oldest search when full, even one that was just hit', async () => {
    const { search, cached } = setup();
    for (let i = 0; i < SEARCH_CACHE_MAX_ENTRIES; i++) await cached.search(`q${i}`);
    await cached.search('q0');
    expect(search).toHaveBeenCalledTimes(SEARCH_CACHE_MAX_ENTRIES);

    await cached.search('one more');
    search.mockClear();
    await cached.search('q1');
    await cached.search(`q${SEARCH_CACHE_MAX_ENTRIES - 1}`);
    await cached.search('one more');
    expect(search).not.toHaveBeenCalled();
    await cached.search('q0');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('counts an expired search that is made again as the newest', async () => {
    const { search, cached } = setup();
    await cached.search('old');
    vi.advanceTimersByTime(SEARCH_CACHE_TTL_MS - 1);
    await cached.search('middle');
    vi.advanceTimersByTime(1);
    await cached.search('old');
    // One more than fits: 'middle' is now the oldest, so it goes and 'old' stays.
    for (let i = 0; i < SEARCH_CACHE_MAX_ENTRIES - 1; i++) await cached.search(`q${i}`);
    search.mockClear();

    await cached.search('old');
    expect(search).not.toHaveBeenCalled();
    await cached.search('middle');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('counts searches still in flight toward the size limit', async () => {
    const { search, cached } = setup();
    search.mockImplementation(() => new Promise<BookSearchResult[]>(() => {}));
    for (let i = 0; i <= SEARCH_CACHE_MAX_ENTRIES; i++) void cached.search(`q${i}`);
    search.mockClear();

    void cached.search('q1');
    expect(search).not.toHaveBeenCalled();
    void cached.search('q0');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('shares one call between identical searches in flight', async () => {
    const { search, cached } = setup();
    const call = deferred();
    search.mockReturnValue(call.promise);
    const both = Promise.all([cached.search('matilda'), cached.search('Matilda')]);
    call.resolve([book('Matilda')]);

    await expect(both).resolves.toEqual([[book('Matilda')], [book('Matilda')]]);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('fails both of two shared searches', async () => {
    const { search, cached } = setup();
    const call = deferred();
    search.mockReturnValue(call.promise);
    const both = Promise.allSettled([cached.search('matilda'), cached.search('matilda')]);
    const error = new Error('down');
    call.reject(error);

    await expect(both).resolves.toEqual([
      { status: 'rejected', reason: error },
      { status: 'rejected', reason: error },
    ]);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('does not remember a failed search', async () => {
    const { search, cached } = setup();
    search.mockRejectedValueOnce(new Error('down'));
    await expect(cached.search('matilda')).rejects.toThrow('down');
    await expect(cached.search('matilda')).resolves.toEqual([book('matilda')]);
    await cached.search('matilda');
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('leaves a newer search alone when an older one fails late', async () => {
    const { search, cached } = setup();
    const slow = deferred();
    search.mockReturnValueOnce(slow.promise);
    const older = cached.search('matilda');
    vi.advanceTimersByTime(SEARCH_CACHE_TTL_MS);
    await cached.search('matilda');

    slow.reject(new Error('timed out'));
    await expect(older).rejects.toThrow('timed out');
    await cached.search('matilda');
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('passes getById through every time', async () => {
    const { getById, cached } = setup();
    await expect(cached.getById('7')).resolves.toEqual(book('7'));
    await cached.getById('7');
    expect(getById.mock.calls).toEqual([['7'], ['7']]);
    expect(cached.name).toBe('hardcover');
  });
});
