// The usual longest gap between the two halves of a double press.
export const DOUBLE_PRESS_MS = 500;

let movedAt = -Infinity;

export function noteMove() {
  movedAt = Date.now();
}

export function scrollWithinSight(element: Element | null) {
  const before = window.scrollY;
  element?.scrollIntoView({ block: 'nearest' });
  if (window.scrollY !== before) noteMove();
}

export const pageJustMoved = () => Date.now() - movedAt < DOUBLE_PRESS_MS;
