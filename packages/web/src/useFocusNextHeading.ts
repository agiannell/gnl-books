import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { focusWithoutRing } from './focus.ts';

/**
 * Call the returned function when the person asks for something that swaps the page's heading. If the
 * heading may be gone by the time of the call, pass the one that was on screen when they asked.
 */
export function useFocusNextHeading() {
  const leaving = useRef<Element | null>(null);
  // A call renders the caller, so the effect runs even if the heading was swapped without it.
  const [, setCalls] = useState(0);

  useLayoutEffect(() => {
    const heading = document.querySelector('h1');
    // No heading is a spinner: the next one is still to come.
    if (!leaving.current || !heading || heading === leaving.current) return;
    leaving.current = null;
    if (document.activeElement !== document.body) return;
    focusWithoutRing(heading);
    window.scrollTo(0, 0);
  });

  return useCallback((from: Element | null = document.querySelector('h1')) => {
    leaving.current = from;
    setCalls((calls) => calls + 1);
  }, []);
}
