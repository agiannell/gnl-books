import { useLayoutEffect, useRef } from 'react';

const screenTop = (element: HTMLElement) => element.getBoundingClientRect().top;
const documentTop = (element: HTMLElement) => screenTop(element) + window.scrollY;

// Scrolls by hand because Safari has no scroll anchoring, and others may anchor above the growth.
export function useHeldPosition<Row extends HTMLElement>(settled: boolean) {
  const row = useRef<Row>(null);
  const held = useRef<{
    top: number;
    scrollY: number;
    documentTop: number;
    stopWatching: () => void;
    hasSettled: boolean;
  } | null>(null);

  function release() {
    // One that holds nothing must not end another's hold as it unmounts.
    if (!held.current) return;
    held.current.stopWatching();
    held.current = null;
    document.documentElement.style.overflowAnchor = '';
  }

  const scrolled = () => Math.abs(window.scrollY - held.current!.scrollY) >= 1;

  function noteWhereTheRowIs() {
    held.current!.scrollY = window.scrollY;
    held.current!.documentTop = documentTop(row.current!);
  }

  function keepInPlace() {
    const moved = screenTop(row.current!) - held.current!.top;
    if (moved !== 0) window.scrollBy(0, moved);
    noteWhereTheRowIs();
  }

  function hold() {
    release();
    const place = {
      top: screenTop(row.current!),
      scrollY: window.scrollY,
      documentTop: documentTop(row.current!),
      stopWatching,
      hasSettled: false,
    };
    function watch() {
      // With the row moved in the page too, the scroll may be the browser's own, off the end of a shorter page.
      const rowMovedInPage = Math.abs(documentTop(row.current!) - place.documentTop) >= 1;
      if (scrolled() && !rowMovedInPage) place.top = screenTop(row.current!);
      noteWhereTheRowIs();
    }
    function stopWatching() {
      window.removeEventListener('scroll', watch);
    }
    window.addEventListener('scroll', watch, { passive: true });
    held.current = place;
    document.documentElement.style.overflowAnchor = 'none';
  }

  // What loads later must not push the row away either, until the reader acts.
  function keepUntilTheReaderActs() {
    const releaseIfScrolled = () => {
      if (scrolled()) release();
    };
    const resized = new ResizeObserver(() => {
      if (!row.current || scrolled()) return release();
      keepInPlace();
    });

    resized.observe(document.body);
    window.addEventListener('scroll', releaseIfScrolled, { passive: true });
    window.addEventListener('pointerdown', release);
    window.addEventListener('keydown', release);
    // A turned phone could otherwise keep the row below the screen.
    window.addEventListener('resize', release);
    held.current!.stopWatching = () => {
      resized.disconnect();
      window.removeEventListener('scroll', releaseIfScrolled);
      window.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', release);
      window.removeEventListener('resize', release);
    };
  }

  // At every draw, as the press itself can take away what is above, long before the save is done.
  useLayoutEffect(() => {
    if (!held.current || held.current.hasSettled) return;
    // A change made elsewhere can take the row's panel away mid-save.
    if (!row.current) return release();
    keepInPlace();
  });

  useLayoutEffect(() => {
    if (!settled || held.current === null || held.current.hasSettled) return;
    held.current.hasSettled = true;
    if (document.activeElement === document.body) row.current!.focus({ preventScroll: true });
    held.current.stopWatching();
    keepUntilTheReaderActs();
  }, [settled]);

  useLayoutEffect(() => release, []);

  return { row, hold, release };
}
