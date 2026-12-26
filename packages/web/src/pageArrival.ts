import { createContext, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { focusWithoutRing } from './focus.ts';

export interface PageArrival {
  pathname: string;
  /** Focuses the heading, once, if the reader has just come to this page. */
  focusHeading: (heading: HTMLElement | null) => void;
}

export const PageArrivalContext = createContext<PageArrival | null>(null);

export function usePageArrival(): PageArrival {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  const shownPathname = useRef(pathname);
  const awaitingHeading = useRef<{ focused: Element | null } | null>(null);

  // A layout effect, so that it runs before the new heading's effect.
  useLayoutEffect(() => {
    if (shownPathname.current === pathname) return;
    shownPathname.current = pathname;
    // A replaced address is still the first load: that is how signing in returns to a page.
    awaitingHeading.current = navigationType === 'REPLACE' ? null : { focused: document.activeElement };
  }, [pathname, navigationType]);

  const focusHeading = useCallback((heading: HTMLElement | null) => {
    const awaiting = awaitingHeading.current;
    if (!awaiting) return;
    awaitingHeading.current = null;
    // Not from someone who has moved elsewhere while the page was loading.
    const movedOn = document.activeElement !== document.body && document.activeElement !== awaiting.focused;
    if (heading && !movedOn) focusWithoutRing(heading);
  }, []);

  return useMemo(() => ({ pathname, focusHeading }), [pathname, focusHeading]);
}
