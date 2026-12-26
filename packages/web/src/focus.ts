export const focusWithoutScrolling = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
};

// Browsers differ on whether a mouse user sees a ring on focus moved by script, so index.css hides it.
export const focusWithoutRing = (element: HTMLElement) => {
  element.toggleAttribute('data-no-ring', true);
  element.addEventListener('blur', function restoreRing() {
    // Leaving the window blurs too, and the element is still the focused one then.
    if (document.activeElement === element) return;
    element.removeAttribute('data-no-ring');
    element.removeEventListener('blur', restoreRing);
  });
  focusWithoutScrolling(element);
};

// The element needs the `below-header` class, or the sticky header can cover it.
export const focusBelowHeader = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: 'nearest' });
};
