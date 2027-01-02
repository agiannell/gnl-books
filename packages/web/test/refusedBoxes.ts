import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';

export const REFUSED_BOXES = [
  { name: 'Title', value: '', message: 'Give the book a title' },
  { name: 'Authors, separated by commas', value: '', message: 'Give at least one author' },
  { name: 'Pages (optional)', value: '12x', message: 'Pages must be a whole number' },
  { name: 'Year published (optional)', value: '19.5', message: 'Year must be a whole number' },
  { name: 'Subtitle (optional)', value: 'x'.repeat(301), message: 'Subtitle must be at most 300 characters' },
  { name: 'Publisher (optional)', value: 'x'.repeat(201), message: 'Publisher must be at most 200 characters' },
  { name: 'Description (optional)', value: 'x'.repeat(5001), message: 'Description must be at most 5000 characters' },
];

// By its whole name, so that a message inside the label would fail the search.
export const box = (name: string) => screen.getByRole('textbox', { name });

export async function replaceText(user: UserEvent, name: string, value: string) {
  box(name).closest('details')?.setAttribute('open', '');
  await user.clear(box(name));
  if (value) await user.paste(value);
}

export function expectRefusedAt(name: string, message: string) {
  expect(screen.getByRole('alert').textContent).toBe(message);
  const describedBy = document.getElementById(box(name).getAttribute('aria-describedby') ?? '');
  expect(describedBy?.textContent).toBe(message);
  expect(box(name).closest('label')!.nextElementSibling).toBe(describedBy);
  expect(box(name).getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(box(name));
}

export function expectNoBoxRefused() {
  for (const each of screen.getAllByRole('textbox')) {
    expect(each.getAttribute('aria-invalid')).toBe('false');
    expect(each.getAttribute('aria-describedby')).toBeNull();
  }
}
