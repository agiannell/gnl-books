import type { BookSearchResult, BookSource } from './types';

// The catalog token is shared by every family, so a search that was just made
// is answered from memory. This is per process (one Lambda container), and it
// only spares repeats: someone sending many different queries is not limited.

/** How long a search is remembered, counted from when it was made. A hit does not extend it. */
export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
/** The most searches held at once, in-flight ones included. The oldest is dropped first. */
export const SEARCH_CACHE_MAX_ENTRIES = 200;

interface Entry {
  /** The promise, not its value, so identical searches in flight share one call. */
  results: Promise<BookSearchResult[]>;
  expiresAt: number;
}

/** The source, with `search` remembered for a while. `getById` goes straight through. */
export function cacheSearches(source: BookSource): BookSource {
  // A Map iterates in insertion order, so its first key is the oldest search.
  const entries = new Map<string, Entry>();

  return {
    name: source.name,

    search(query, options) {
      // Case and spacing only. Accents and punctuation stay, since the catalog may answer them differently.
      const text = query.toLowerCase().trim().replace(/\s+/g, ' ');
      const key = JSON.stringify([text, options?.limit]);

      const held = entries.get(key);
      if (held && Date.now() < held.expiresAt) return held.results;

      // Deleted before it is set again, so a renewed search counts as the newest.
      entries.delete(key);
      if (entries.size >= SEARCH_CACHE_MAX_ENTRIES) entries.delete(entries.keys().next().value!);

      const entry: Entry = { results: source.search(query, options), expiresAt: Date.now() + SEARCH_CACHE_TTL_MS };
      entries.set(key, entry);
      // A failure is not remembered. Only this call's own entry is removed: a newer one may have replaced it.
      entry.results.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return entry.results;
    },

    getById: (sourceId) => source.getById(sourceId),
  };
}
