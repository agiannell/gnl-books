export const focusWithoutScrolling = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
};

// The element needs the `below-header` class, or the sticky header can cover it.
export const focusBelowHeader = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: 'nearest' });
};
