export const focusWithoutScrolling = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
};
