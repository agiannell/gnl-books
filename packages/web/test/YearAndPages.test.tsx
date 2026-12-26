import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import YearAndPages from '../src/YearAndPages.tsx';

describe('YearAndPages', () => {
  it.each([
    [2016, null, '2016'],
    [null, 240, '240 pages'],
    [null, null, ''],
  ])('says only what is known (year %s, pages %s)', (releaseYear, pages, words) => {
    const { container } = render(<YearAndPages releaseYear={releaseYear} pages={pages} as="p" size="3" />);
    expect(container.textContent).toBe(words);
  });
});
