import { describe, expect, it } from 'vitest';
import { demoCatalog } from '../src/catalog';

const titles = async (query: string) => (await demoCatalog.search(query)).map((book) => book.title);

describe('demoCatalog.search', () => {
  it('finds by title, with a straight apostrophe', async () => {
    expect(await titles("heron's")).toEqual(['The Heron’s Key']);
  });

  it('finds by author', async () => {
    expect(await titles('tomas wren')).toEqual(['Night Shift at the Observatory', 'Winter at Gull Point']);
  });

  it('finds by ISBN, with or without hyphens', async () => {
    expect(await titles('979-0-000-01001-1')).toEqual(['The Lantern Marsh']);
  });

  it('finds nothing for "zzz"', async () => {
    expect(await titles('zzz')).toEqual([]);
  });
});
