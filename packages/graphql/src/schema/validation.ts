import {
  compactIsbn,
  ISBN10_PATTERN,
  ISBN13_PATTERN,
  isUuid,
  type Finish,
  type MoveState,
  type Shelf,
} from '@gnl-books/core';
import {
  MAX_AUTHOR_CHARACTERS,
  MAX_AUTHORS,
  MAX_DESCRIPTION_CHARACTERS,
  MAX_EMAIL_CHARACTERS,
  MAX_EMOJI_CHARACTERS,
  MAX_GOAL_YEAR,
  MAX_NAME_CHARACTERS,
  MAX_PAGE,
  MAX_PERCENT,
  MAX_PIN_DIGITS,
  MAX_PUBLISHER_CHARACTERS,
  MAX_RATING,
  MAX_READS,
  MAX_RELEASE_YEAR,
  MAX_SUBTITLE_CHARACTERS,
  MAX_TITLE_CHARACTERS,
  MIN_DATE_YEAR,
  MIN_GOAL_YEAR,
  MIN_PIN_DIGITS,
  MIN_RATING,
  MIN_RELEASE_YEAR,
  PIN_PATTERN,
} from '@gnl-books/limits';
import type { ManualBookInput } from './bookInputs';
import { badInput } from './errors';
import type { MoveStateInput } from './shelfInputs';

export function requireName(value: string, label: string): string {
  const name = value.trim();
  if (name.length < 1 || name.length > MAX_NAME_CHARACTERS) {
    throw badInput(`${label} must be 1 to ${MAX_NAME_CHARACTERS} characters`);
  }
  return name;
}

export function requirePin(pin: string): void {
  if (!PIN_PATTERN.test(pin)) throw badInput(`PIN must be ${MIN_PIN_DIGITS} to ${MAX_PIN_DIGITS} digits`);
}

export function optionalEmoji(value: string | null | undefined): string | undefined {
  const emoji = value?.trim();
  if (!emoji) return undefined;
  // Code points, not `length`: one emoji can be several UTF-16 units.
  if (Array.from(emoji).length > MAX_EMOJI_CHARACTERS) {
    throw badInput(`Emoji must be at most ${MAX_EMOJI_CHARACTERS} characters`);
  }
  return emoji;
}

export function optionalColor(value: string | null | undefined): string | undefined {
  const color = value?.trim();
  if (!color) return undefined;
  if (!COLOR.test(color)) throw badInput('Color must look like #3366cc');
  return color;
}

// Not a full address check (a confirmation email is the real one): it catches a typo before a request is made.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requireEmail(value: string): string {
  const email = value.trim();
  if (email.length > MAX_EMAIL_CHARACTERS || !EMAIL_PATTERN.test(email)) throw badInput('Enter a valid email address');
  return email;
}

export function requireRating(rating: number): void {
  if (rating < MIN_RATING || rating > MAX_RATING) throw badInput(`Rating must be ${MIN_RATING} to ${MAX_RATING}`);
}

export function requireGoalYear(year: number): void {
  if (year < MIN_GOAL_YEAR || year > MAX_GOAL_YEAR) throw badInput(`Year must be ${MIN_GOAL_YEAR} to ${MAX_GOAL_YEAR}`);
}

/** A real year, month or day: "2026-02-30" has the right shape and is not one. */
function isCalendarDate(value: string): boolean {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value)) return false;
  const [year, month = 1, day = 1] = value.split('-').map(Number) as [number, number?, number?];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < MIN_DATE_YEAR) return false;
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function requireCalendarDate(value: string): void {
  if (!isCalendarDate(value)) throw badInput('Date must look like 2026, 2026-11 or 2026-11-08');
}

export function dateChange(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const date = value?.trim() || null;
  if (date !== null) requireCalendarDate(date);
  return date;
}

export function requestedFinish(shelf: Shelf, dateRead: string | undefined, dateUnknown: boolean): Finish {
  if (dateRead === undefined && !dateUnknown) return 'today';
  if (shelf !== 'read') throw badInput('Only a book going to the Read shelf has a finish date');
  if (dateRead === undefined) return 'unknown';
  if (dateUnknown) throw badInput('Give either a finish date or say it is unknown, not both');
  requireCalendarDate(dateRead);
  return { dateRead };
}

export function requireId(value: string | number): string {
  const id = String(value);
  if (!isUuid(id)) throw badInput('That is not an id');
  return id;
}

function optionalDate(value: string | null | undefined): string | null {
  if (value == null) return null;
  requireCalendarDate(value);
  return value;
}

export const readDates = (seen: { dateStarted?: string | null | undefined; dateRead?: string | null | undefined }) => ({
  dateStarted: optionalDate(seen.dateStarted),
  dateRead: optionalDate(seen.dateRead),
});

export function requirePercent(percent: number): number {
  if (!Number.isInteger(percent) || percent < 0 || percent > MAX_PERCENT) {
    throw badInput(`The percentage must be a whole number from 0 to ${MAX_PERCENT}`);
  }
  return percent;
}

export function requireMoveState(input: typeof MoveStateInput.$inferInput): MoveState {
  const currentPercent = input.currentPercent == null ? null : requirePercent(input.currentPercent);
  const currentPage = input.currentPage ?? null;
  if (currentPage !== null && (currentPage < 0 || currentPage > MAX_PAGE))
    throw badInput(`Page must be 0 to ${MAX_PAGE}`);
  if (input.reads.length > MAX_READS) throw badInput(`A book can have at most ${MAX_READS} reads`);
  return {
    shelf: input.shelf,
    dateStarted: optionalDate(input.dateStarted),
    dateRead: optionalDate(input.dateRead),
    currentPage,
    currentPercent,
    reads: input.reads.map((read) => ({ id: requireId(read.id), ...readDates(read) })),
  };
}

const COLOR = /^#[0-9a-f]{6}$/i;

/** Trimmed text of 1 to `max` characters. */
function requireText(value: string, label: string, max: number): string {
  const text = value.trim();
  if (text.length < 1 || text.length > max) throw badInput(`${label} must be 1 to ${max} characters`);
  return text;
}

/** The object without its undefined properties, which an optional field cannot hold under exactOptionalPropertyTypes. */
function withoutUndefined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as never;
}

/** Trimmed text within a length, or undefined when blank. */
function optionalText(value: string | null | undefined, label: string, max: number): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (text.length > max) throw badInput(`${label} must be at most ${max} characters`);
  return text;
}

/** Digits only (hyphens and spaces are allowed on input), checked for shape, not for the check digit. */
function optionalIsbn(value: string | null | undefined, label: string, shape: RegExp): string | undefined {
  const text = compactIsbn(value ?? '');
  if (!text) return undefined;
  if (!shape.test(text)) throw badInput(`${label} is not the right length or has invalid characters`);
  return text;
}

function optionalInt(value: number | null | undefined, label: string, min: number, max: number): number | undefined {
  if (value == null) return undefined;
  if (value < min || value > max) throw badInput(`${label} must be ${min} to ${max}`);
  return value;
}

export function requireManualBook(input: typeof ManualBookInput.$inferInput) {
  const title = requireText(input.title, 'Title', MAX_TITLE_CHARACTERS);
  const authors = input.authors.map((a) => requireText(a, 'Author', MAX_AUTHOR_CHARACTERS));
  if (authors.length < 1 || authors.length > MAX_AUTHORS) throw badInput(`Give 1 to ${MAX_AUTHORS} authors`);
  return withoutUndefined({
    title,
    authors,
    subtitle: optionalText(input.subtitle, 'Subtitle', MAX_SUBTITLE_CHARACTERS),
    pages: optionalInt(input.pages, 'Pages', 1, MAX_PAGE),
    releaseYear: optionalInt(input.releaseYear, 'Release year', MIN_RELEASE_YEAR, MAX_RELEASE_YEAR),
    isbn13: optionalIsbn(input.isbn13, 'ISBN-13', ISBN13_PATTERN),
    isbn10: optionalIsbn(input.isbn10, 'ISBN-10', ISBN10_PATTERN),
    publisher: optionalText(input.publisher, 'Publisher', MAX_PUBLISHER_CHARACTERS),
    description: optionalText(input.description, 'Description', MAX_DESCRIPTION_CHARACTERS),
  });
}
