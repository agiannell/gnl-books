import { describe, expect, it } from 'vitest';
import { apiNotice, apiTarget } from '../apiTarget.ts';

describe('apiTarget', () => {
  it('is the API on this machine when GNL_BOOKS_API is not set', () => {
    expect(apiTarget({})).toBe('http://localhost:4000');
  });

  it('is the live site when GNL_BOOKS_API names it', () => {
    expect(apiTarget({ GNL_BOOKS_API: 'https://books.gnlfamily.com' })).toBe('https://books.gnlfamily.com');
  });

  it.each(['books.gnlfamily.com', 'localhost:4000', 'ftp://books.gnlfamily.com'])(
    'refuses %s with a message that names the variable',
    (address) => {
      expect(() => apiTarget({ GNL_BOOKS_API: address })).toThrow(/GNL_BOOKS_API must be an http or https URL/);
    },
  );
});

describe('apiNotice', () => {
  it('names the API the dev server uses', () => {
    expect(apiNotice('http://localhost:4000')).toBe('API: http://localhost:4000');
  });

  it('says that the live site is real data', () => {
    expect(apiNotice('https://books.gnlfamily.com')).toMatch(/live site.*real data/);
  });
});
