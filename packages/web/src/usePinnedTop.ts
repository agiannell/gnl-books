import { useEffect, useRef } from 'react';

/** Keeps an element where `margin-top: auto` put it, so that what appears inside it later doesn't lift it. */
export function usePinnedTop<Pinned extends HTMLElement>() {
  const pinned = useRef<Pinned>(null);
  const pinnedAtWidth = useRef(0);

  useEffect(() => {
    function unpinAtNewWidth() {
      // A phone's address bar resizes the height alone.
      if (window.innerWidth !== pinnedAtWidth.current) pinned.current!.style.marginTop = '';
    }
    window.addEventListener('resize', unpinAtNewWidth);
    return () => window.removeEventListener('resize', unpinAtNewWidth);
  }, []);

  function pin() {
    pinned.current!.style.marginTop = getComputedStyle(pinned.current!).marginTop;
    pinnedAtWidth.current = window.innerWidth;
  }

  return { pinned, pin };
}
