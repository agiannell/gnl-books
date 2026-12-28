import { useLayoutEffect, useRef } from 'react';
import { focusBelowHeader } from './focus.ts';

// For a list whose row can take the focus with it. No count, while the list is loading, is not fewer.
export function useFocusWhenFewer(count: number | undefined, target: () => HTMLElement | null) {
  const before = useRef(count);
  useLayoutEffect(() => {
    if (count === undefined) return;
    if (before.current !== undefined && count < before.current && document.activeElement === document.body) {
      focusBelowHeader(target());
    }
    before.current = count;
  });
}
