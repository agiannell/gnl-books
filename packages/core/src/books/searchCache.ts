import type { BookSearchResult, BookSource } from './types';

export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
export const SEARCH_CACHE_MAX_ENTRIES = 200;

interface Entry {
  results: Promise<BookSearchResult[]>;
  expiresAt: number;
}

export function cacheSearches(source: BookSource): BookSource {
  const entries = new Map<string, Entry>();

  return {
    name: source.name,

    search(query, options) {
      // Accents and punctuation are kept: the catalog may answer them differently.
      const text = query.toLowerCase().trim().replace(/\s+/g, ' ');
      const key = JSON.stringify([text, options?.limit]);

      const held = entries.get(key);
      if (held && Date.now() < held.expiresAt) return held.results;

      // Delete before set, so a renewed search becomes the newest.
      entries.delete(key);
      if (entries.size >= SEARCH_CACHE_MAX_ENTRIES) entries.delete(entries.keys().next().value!);

      const entry: Entry = { results: source.search(query, options), expiresAt: Date.now() + SEARCH_CACHE_TTL_MS };
      entries.set(key, entry);
      // A failure removes only its own entry: a newer search may have replaced it.
      entry.results.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return entry.results;
    },

    getById: (sourceId) => source.getById(sourceId),
  };
}
