import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORT_LIMITS, exportGoodreadsCsv } from '../src/csv';
import type { Db } from '../src/db';
import type { ShelfEntry } from '../src/shelf';

const { countShelf, listShelfPart } = vi.hoisted(() => ({ countShelf: vi.fn(), listShelfPart: vi.fn() }));
vi.mock('../src/shelf', () => ({ countShelf, listShelfPart }));
vi.mock('../src/profiles', () => ({ getProfile: async () => ({ id: 'p-1' }) }));

const entry = (id: string): ShelfEntry => ({
  id,
  profileId: 'p-1',
  shelf: 'to-read',
  rating: null,
  review: null,
  dateAdded: '2026-03-02',
  dateStarted: null,
  dateRead: null,
  readCount: 0,
  currentPage: null,
  currentPercent: null,
  owned: false,
  tags: [],
  reads: [],
  book: {
    id: `book-${id}`,
    sourceId: null,
    title: `Book ${id}`,
    subtitle: null,
    authors: ['A'],
    isbn13: null,
    isbn10: null,
    pages: null,
    releaseYear: null,
    coverUrl: null,
    seriesName: null,
    seriesPosition: null,
    description: null,
    publisher: null,
    binding: null,
  },
});

const exportWith = (limits: Partial<typeof EXPORT_LIMITS>) =>
  exportGoodreadsCsv({} as Db, 'family-1', 'p-1', { ...EXPORT_LIMITS, ...limits });

beforeEach(() => {
  countShelf.mockReset();
  listShelfPart.mockReset();
});

describe('exportGoodreadsCsv limits', () => {
  it('allows 10,000 books in parts of 500', () => {
    expect(EXPORT_LIMITS).toMatchObject({ books: 10_000, partSize: 500 });
  });

  it('refuses a shelf over the limit without loading it, naming the limit', async () => {
    countShelf.mockResolvedValue(10_001);
    await expect(exportWith({})).rejects.toThrow('more than 10,000 books');
    expect(listShelfPart).not.toHaveBeenCalled();
  });

  it('gives the same refusal when the shelf passes the limit while its parts load', async () => {
    countShelf.mockResolvedValue(2);
    listShelfPart
      .mockResolvedValueOnce({ entries: [entry('1'), entry('2')], next: 'book-2' })
      .mockResolvedValueOnce({ entries: [entry('3')], next: null });
    await expect(exportWith({ books: 2, partSize: 2 })).rejects.toThrow('more than 2 books');
  });

  it('stops loading once the file is too large to send', async () => {
    countShelf.mockResolvedValue(2);
    listShelfPart.mockResolvedValue({ entries: [entry('1')], next: 'book-1' });
    await expect(exportWith({ answerBytes: 10, partSize: 1 })).rejects.toThrow('too long to fit');
    expect(listShelfPart).toHaveBeenCalledTimes(1);
  });
});
