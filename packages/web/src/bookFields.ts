import { MAX_DESCRIPTION_CHARACTERS, MAX_PUBLISHER_CHARACTERS, MAX_SUBTITLE_CHARACTERS } from '@gnl-books/limits';
import type { EditBookPageQuery } from './queries.generated.ts';

export type EditableBook = NonNullable<NonNullable<EditBookPageQuery['profile']>['entry']>['book'];

export interface BookFieldValues {
  title: string;
  authors: string;
  pages: string;
  year: string;
  subtitle: string;
  publisher: string;
  description: string;
}

export const EMPTY_BOOK_FIELDS: BookFieldValues = {
  title: '',
  authors: '',
  pages: '',
  year: '',
  subtitle: '',
  publisher: '',
  description: '',
};

export const DETAIL_LIMITS = {
  subtitle: MAX_SUBTITLE_CHARACTERS,
  publisher: MAX_PUBLISHER_CHARACTERS,
  description: MAX_DESCRIPTION_CHARACTERS,
};

type DetailField = keyof typeof DETAIL_LIMITS;

export interface FieldProblem {
  field: keyof BookFieldValues;
  message: string;
}

export interface TypedBook {
  title: string;
  authors: string[];
  pages: number | null;
  releaseYear: number | null;
  subtitle?: string;
  publisher?: string;
  description?: string;
}

/** A whole number from a text box, null when it is empty, or undefined when it is not a number. */
function wholeNumber(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

export function typedBook(fields: BookFieldValues): { book: TypedBook } | { problem: FieldProblem } {
  const title = fields.title.trim();
  const authors = fields.authors
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const pages = wholeNumber(fields.pages);
  const releaseYear = wholeNumber(fields.year);
  if (!title) return { problem: { field: 'title', message: 'Give the book a title' } };
  if (authors.length === 0) return { problem: { field: 'authors', message: 'Give at least one author' } };
  if (pages === undefined) return { problem: { field: 'pages', message: 'Pages must be a whole number' } };
  if (releaseYear === undefined) return { problem: { field: 'year', message: 'Year must be a whole number' } };

  const book: TypedBook = { title, authors, pages, releaseYear };
  for (const detail of Object.keys(DETAIL_LIMITS) as DetailField[]) {
    const text = fields[detail].trim();
    const limit = DETAIL_LIMITS[detail];
    const label = detail[0]!.toUpperCase() + detail.slice(1);
    if (text.length > limit) {
      return { problem: { field: detail, message: `${label} must be at most ${limit} characters` } };
    }
    if (text) book[detail] = text;
  }
  return { book };
}

export function bookFieldValues(
  book: Pick<EditableBook, 'title' | 'authors' | 'pages' | 'releaseYear' | 'subtitle' | 'publisher' | 'description'>,
): BookFieldValues {
  return {
    title: book.title,
    authors: book.authors.join(', '),
    pages: book.pages?.toString() ?? '',
    year: book.releaseYear?.toString() ?? '',
    subtitle: book.subtitle ?? '',
    publisher: book.publisher ?? '',
    description: book.description ?? '',
  };
}
