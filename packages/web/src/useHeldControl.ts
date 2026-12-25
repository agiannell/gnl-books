import { useLayoutEffect, useRef } from 'react';

const screenTop = (element: Element) => element.getBoundingClientRect().top;

function scrollBackTo(control: Element, top: number, page: HTMLElement) {
  page.style.minHeight = '';
  const moved = screenTop(control) - top;
  if (Math.abs(moved) < 1) return;
  // A shorter page cannot stay scrolled this far, so it is kept just tall enough.
  if (moved > 0) {
    const pageTop = screenTop(page) + window.scrollY;
    page.style.minHeight = `${Math.ceil(window.scrollY + moved + window.innerHeight - pageTop)}px`;
  }
  window.scrollBy(0, moved);
}

/**
 * Call `hold` with a control before changing what is under it. `pending` is true while part of the change is
 * still to be drawn. The room is added to the parent of `container`, below whatever follows it.
 */
export function useHeldControl<Container extends HTMLElement>(pending: boolean) {
  const container = useRef<Container>(null);
  const held = useRef<{ control: Element; top: number; stopWatching: () => void } | null>(null);

  function release() {
    held.current?.stopWatching();
    held.current = null;
  }

  function hold(control: Element) {
    release();
    const place = { control, top: screenTop(control), stopWatching };
    // So that a scroll by the reader, while the rest is still being drawn, is not undone.
    function watch() {
      place.top = screenTop(control);
    }
    function stopWatching() {
      window.removeEventListener('scroll', watch);
    }
    window.addEventListener('scroll', watch, { passive: true });
    held.current = place;
  }

  useLayoutEffect(() => {
    if (held.current === null) return;
    scrollBackTo(held.current.control, held.current.top, container.current!.parentElement!);
    if (!pending) release();
  });

  useLayoutEffect(() => release, []);

  return { container, hold };
}
