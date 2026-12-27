import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Confirmation, Problem } from '../src/ui.tsx';

// A page 800px tall on screen, where the message pushes the marked row 40px down.
const draw = (rowTop: number) => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = rowTop + (document.querySelector('.rt-CalloutRoot') ? 40 : 0);
    return (this.hasAttribute('data-keep-still') ? { top, bottom: top + 30 } : { top: 0, bottom: 0 }) as DOMRect;
  });
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
  return vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
};

const page = (message: string | null, Message: typeof Problem = Confirmation) => (
  <>
    <Message>{message}</Message>
    <div data-keep-still />
  </>
);

describe('the marked row, when a message above it comes or goes', () => {
  afterEach(() => void vi.restoreAllMocks());

  it.each([
    ['a confirmation', Confirmation],
    ['a problem', Problem],
  ])('stays where it was on screen as %s appears', (_name, Message) => {
    const scrollBy = draw(400);
    const view = render(page(null, Message));
    view.rerender(page('Saved', Message));
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, 40);
  });

  it('stays where it was on screen as the message goes', () => {
    const scrollBy = draw(400);
    const view = render(page('Saved'));
    view.rerender(page(null));
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith(0, -40);
  });

  it('is left alone when the browser scrolled but the message did not push it', () => {
    let scrollY = 500;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
    // The page is 500px of scrolled content, and the row stays put in it.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: 900 - scrollY, bottom: 930 - scrollY }) as DOMRect);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const view = render(page(null));
    scrollY = 450;
    view.rerender(page('Saved'));
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it.each([
    ['below', 900],
    ['above', -100],
  ])('is left alone when it is %s the screen', (_where, rowTop) => {
    const scrollBy = draw(rowTop);
    const view = render(page(null));
    view.rerender(page('Saved'));
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
