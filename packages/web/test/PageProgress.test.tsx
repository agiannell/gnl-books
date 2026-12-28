import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PageProgress from '../src/PageProgress.tsx';

const words = (page: number, pageCount: number | null) =>
  render(<PageProgress page={page} pageCount={pageCount} as="p" size="3" />).container.textContent;

describe('PageProgress', () => {
  it.each([
    [0, 300, 'Page 0 of 300 (0%)'],
    [120, 300, 'Page 120 of 300 (40%)'],
    [299, 300, 'Page 299 of 300 (99%)'],
    [300, 300, 'Page 300 of 300 (100%)'],
    [320, 300, 'Page 320 of 300 (100%)'],
    // 29 / 100 * 100 is a little under 29 in floating point.
    [29, 100, 'Page 29 of 100 (29%)'],
  ])('reads page %i of %i as “%s”', (page, pageCount, expected) => {
    expect(words(page, pageCount)).toBe(expected);
  });

  it('gives no percentage without a page count', () => {
    expect(words(120, null)).toBe('Page 120');
  });
});
