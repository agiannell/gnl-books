import { useLayoutEffect, useRef } from 'react';

const documentTop = (element: HTMLElement) => element.getBoundingClientRect().top + window.scrollY;

// Scrolls by hand because Safari has no scroll anchoring, and others may anchor above the growth.
export function useHeldPosition<Row extends HTMLElement>(settled: boolean) {
  const row = useRef<Row>(null);
  const held = useRef<{ top: number; scrollY: number; stopWatching: () => void } | null>(null);

  function release() {
    // One that holds nothing must not end another's hold as it unmounts.
    if (!held.current) return;
    held.current.stopWatching();
    held.current = null;
    document.documentElement.style.overflowAnchor = '';
  }

  function hold() {
    release();
    const place = { top: documentTop(row.current!), scrollY: window.scrollY, stopWatching };
    function watch() {
      // Once the row has moved, a scroll may be the browser's own, off the end of a shorter page.
      if (Math.abs(documentTop(row.current!) - place.top) < 1) place.scrollY = window.scrollY;
    }
    function stopWatching() {
      window.removeEventListener('scroll', watch);
    }
    window.addEventListener('scroll', watch, { passive: true });
    held.current = place;
    document.documentElement.style.overflowAnchor = 'none';
  }

  // What loads later must not push the row away either, until the reader scrolls or presses something.
  function keepUntilTheReaderActs() {
    const top = row.current!.getBoundingClientRect().top;
    let scrollY = window.scrollY;
    const scrolled = () => Math.abs(window.scrollY - scrollY) >= 1;
    const releaseIfScrolled = () => {
      if (scrolled()) release();
    };
    const resized = new ResizeObserver(() => {
      if (!row.current || scrolled()) return release();
      window.scrollBy(0, row.current.getBoundingClientRect().top - top);
      scrollY = window.scrollY;
    });

    resized.observe(document.body);
    window.addEventListener('scroll', releaseIfScrolled, { passive: true });
    window.addEventListener('pointerdown', release);
    window.addEventListener('keydown', release);
    held.current!.stopWatching = () => {
      resized.disconnect();
      window.removeEventListener('scroll', releaseIfScrolled);
      window.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', release);
    };
  }

  useLayoutEffect(() => {
    if (!settled || held.current === null) return;
    const moved = documentTop(row.current!) - held.current.top;
    // A page that got shorter may already have been scrolled up by the browser.
    const clamped = moved < 0 ? held.current.scrollY - window.scrollY : 0;
    window.scrollBy(0, moved + clamped);
    if (document.activeElement === document.body) row.current!.focus({ preventScroll: true });
    held.current.stopWatching();
    keepUntilTheReaderActs();
  }, [settled]);

  useLayoutEffect(() => release, []);

  return { row, hold, release };
}
