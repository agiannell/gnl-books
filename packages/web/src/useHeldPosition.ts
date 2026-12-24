import { useLayoutEffect, useRef } from 'react';

const documentTop = (element: HTMLElement) => element.getBoundingClientRect().top + window.scrollY;

// Scrolls by hand because Safari has no scroll anchoring, and others may anchor above the growth.
export function useHeldPosition<Row extends HTMLElement>(settled: boolean) {
  const row = useRef<Row>(null);
  const heldTop = useRef<number | null>(null);

  function release() {
    heldTop.current = null;
    document.documentElement.style.overflowAnchor = '';
  }

  function hold() {
    heldTop.current = documentTop(row.current!);
    document.documentElement.style.overflowAnchor = 'none';
  }

  useLayoutEffect(() => {
    if (!settled || heldTop.current === null) return;
    window.scrollBy(0, documentTop(row.current!) - heldTop.current);
    if (document.activeElement === document.body) row.current!.focus({ preventScroll: true });
    release();
  }, [settled]);

  useLayoutEffect(() => release, []);

  return { row, hold, release };
}
