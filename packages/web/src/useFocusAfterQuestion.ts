import { useLayoutEffect, useRef } from 'react';
import { focusBelowHeader } from './focus.ts';

// A layout effect, so that it runs ahead of `useHeldPosition`, which takes any focus left on the page.
export function useFocusAfterQuestion(open: boolean, target: () => HTMLElement | null) {
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body) focusBelowHeader(target());
    wasOpen.current = open;
  });
}
