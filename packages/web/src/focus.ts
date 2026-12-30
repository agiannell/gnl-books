import type { KeyboardEvent, MouseEvent } from 'react';

// For a textarea or date field: a browser scrolls only as far as the part being typed in.
export function showWholeAfterTab(event: KeyboardEvent<HTMLElement>) {
  if (event.key === 'Tab') event.currentTarget.scrollIntoView({ block: 'nearest' });
}

// Safari does not focus a button that is clicked. A click made by the Enter key has no `detail`.
export function focusClicked(event: MouseEvent<HTMLButtonElement>) {
  if (event.detail > 0) event.currentTarget.focus({ preventScroll: true });
}

export const focusWithoutScrolling = (element: HTMLElement | null) => {
  element?.focus({ preventScroll: true });
};

// A button that was pressed may have lost focus. Anyone who has moved on keeps theirs.
export function refocus(target: HTMLElement | null, pressed: Element | null) {
  if (document.activeElement === pressed || document.activeElement === document.body) focusWithoutScrolling(target);
}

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

// The message must be drawn first, inside the field's `below-header` ancestor, to come into view with it.
export function focusProblem(field: HTMLElement) {
  focusWithoutScrolling(field);
  field.closest('.below-header')!.scrollIntoView({ block: 'nearest' });
}

// For a button that has just been hidden, which keeps the focus until the browser next draws.
export function focusIfLost(target: HTMLElement | null, hidden: Element | null) {
  if (document.activeElement === hidden || document.activeElement === document.body) focusBelowHeader(target);
}
