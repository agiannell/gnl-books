import { flushSync } from 'react-dom';

/** Makes a change without letting `control` move on screen, adding room to `container` if the page got too short. */
export function keepInPlace(control: HTMLElement, container: HTMLElement, change: () => void) {
  const top = control.getBoundingClientRect().top;
  container.style.paddingBottom = '';
  flushSync(change);

  const moved = control.getBoundingClientRect().top - top;
  if (moved === 0) return;
  if (moved > 0) container.style.paddingBottom = `${moved}px`;
  window.scrollBy(0, moved);
}
