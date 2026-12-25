import { useLayoutEffect, useRef } from 'react';

const documentTop = (element: HTMLElement) => element.getBoundingClientRect().top + window.scrollY;

// Scrolls by hand because Safari has no scroll anchoring, and others may anchor above the growth.
export function useHeldPosition<Row extends HTMLElement>(settled: boolean) {
  const row = useRef<Row>(null);
  const held = useRef<{ top: number; scrollY: number } | null>(null);

  function release() {
    held.current = null;
    document.documentElement.style.overflowAnchor = '';
  }

  function hold() {
    held.current = { top: documentTop(row.current!), scrollY: window.scrollY };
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
