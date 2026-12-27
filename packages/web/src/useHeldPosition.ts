import { useLayoutEffect, useRef } from 'react';

const documentTop = (element: HTMLElement) => element.getBoundingClientRect().top + window.scrollY;

type Place = { row: HTMLElement; top: number; scrollY: number; stopWatching: () => void };

const holding = new Set<Place>();

/** Call before a message changes. The function returned puts the `data-keep-still` row back where it was on screen. */
export function keepMarkedRow(): (() => void) | null {
  const marked = document.querySelector<HTMLElement>('[data-keep-still]');
  if (!marked) return null;
  const { top, bottom } = marked.getBoundingClientRect();
  const headerBottom = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
  if (bottom <= headerBottom || top >= window.innerHeight) return null;

  const markedTop = documentTop(marked);
  const holds = [...holding].map((place) => ({ place, top: place.top, rowTop: documentTop(place.row) }));
  return () => {
    // A browser can also scroll during the change, off the end of a shorter page, with the row not pushed at all.
    if (Math.abs(documentTop(marked) - markedTop) < 1) return;
    // Or a hold still waiting would scroll for the same growth a second time.
    for (const hold of holds) hold.place.top = hold.top + documentTop(hold.place.row) - hold.rowTop;
    window.scrollBy(0, marked.getBoundingClientRect().top - top);
    for (const { place } of holds) place.scrollY = window.scrollY;
  };
}

// Scrolls by hand because Safari has no scroll anchoring, and others may anchor above the growth.
export function useHeldPosition<Row extends HTMLElement>(settled: boolean) {
  const row = useRef<Row>(null);
  const held = useRef<Place | null>(null);

  function release() {
    held.current?.stopWatching();
    if (held.current) holding.delete(held.current);
    held.current = null;
    document.documentElement.style.overflowAnchor = '';
  }

  function hold() {
    release();
    const place = { row: row.current!, top: documentTop(row.current!), scrollY: window.scrollY, stopWatching };
    function watch() {
      // Once the row has moved, a scroll may be the browser's own, off the end of a shorter page.
      if (Math.abs(documentTop(row.current!) - place.top) < 1) place.scrollY = window.scrollY;
    }
    function stopWatching() {
      window.removeEventListener('scroll', watch);
    }
    window.addEventListener('scroll', watch, { passive: true });
    held.current = place;
    holding.add(place);
    document.documentElement.style.overflowAnchor = 'none';
  }

  useLayoutEffect(() => {
    if (!settled || held.current === null) return;
    const moved = documentTop(row.current!) - held.current.top;
    // A page that got shorter may already have been scrolled up by the browser.
    const clamped = moved < 0 ? held.current.scrollY - window.scrollY : 0;
    window.scrollBy(0, moved + clamped);
    if (document.activeElement === document.body) row.current!.focus({ preventScroll: true });
    release();
  }, [settled]);

  useLayoutEffect(() => release, []);

  return { row, hold, release };
}
