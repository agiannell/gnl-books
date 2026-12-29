import {
  addManualBook,
  editManualBook,
  cacheHardcoverBook,
  getBook,
  type BookSearchResult,
  type StoredBook,
} from '@gnl-books/core';
import { MAX_SEARCH_CHARACTERS } from '@gnl-books/limits';
import { GraphQLError } from 'graphql';
import { ManualBookInput } from './bookInputs';
import { builder, EXPENSIVE } from './builder';
import { badInput, viaCatalog } from './errors';
import { requireManualBook } from './validation';

// A search hit or an imported book. `id` is ours and is null until the book has
// been imported into the library; `sourceId` is the catalog's own.
type BookShape = (BookSearchResult & { id: string | null }) | StoredBook;
export const BookRef = builder.objectRef<BookShape>('Book');
BookRef.implement({
  fields: (t) => ({
    id: t.id({ nullable: true, resolve: (book) => book.id }),
    // Null for a book entered by hand, which has no catalog id.
    sourceId: t.string({ nullable: true, resolve: (book) => book.sourceId ?? null }),
    title: t.exposeString('title'),
    subtitle: t.string({ nullable: true, resolve: (book) => book.subtitle ?? null }),
    authors: t.stringList({ resolve: (book) => book.authors }),
    isbn13: t.string({ nullable: true, resolve: (book) => book.isbn13 ?? null }),
    isbn10: t.string({ nullable: true, resolve: (book) => book.isbn10 ?? null }),
    pages: t.int({ nullable: true, resolve: (book) => book.pages ?? null }),
    releaseYear: t.int({ nullable: true, resolve: (book) => book.releaseYear ?? null }),
    coverUrl: t.string({ nullable: true, resolve: (book) => book.coverUrl ?? null }),
    seriesName: t.string({ nullable: true, resolve: (book) => book.seriesName ?? null }),
    seriesPosition: t.float({ nullable: true, resolve: (book) => book.seriesPosition ?? null }),
    description: t.string({ nullable: true, resolve: (book) => book.description ?? null }),
    publisher: t.string({ nullable: true, resolve: (book) => book.publisher ?? null }),
    binding: t.string({ nullable: true, resolve: (book) => book.binding ?? null }),
  }),
});

builder.queryFields((t) => ({
  // Searches the catalog. Nothing is written: a hit becomes a library book only
  // through importBook.
  searchBooks: t.field({
    type: [BookRef],
    authScopes: { inFamily: true },
    complexity: { field: EXPENSIVE, multiplier: 1 },
    args: { query: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      const query = args.query.trim();
      if (!query || query.length > MAX_SEARCH_CHARACTERS) {
        throw badInput(`Search must be 1 to ${MAX_SEARCH_CHARACTERS} characters`);
      }
      const hits = await viaCatalog(() => ctx.books.search(query));
      return hits.map((hit) => ({ ...hit, id: null }));
    },
  }),

  // A library book by our id. Null for an unknown or malformed id. Books are
  // shared across families (they are catalog data), so any signed-in member can
  // look one up; the id is random, so it cannot be guessed.
  book: t.field({
    type: BookRef,
    nullable: true,
    authScopes: { inFamily: true },
    args: { id: t.arg.id() },
    resolve: async (_root, args, ctx) => (await getBook(ctx.db, String(args.id))) ?? null,
  }),
}));

builder.mutationFields((t) => ({
  // For a book the catalog cannot find. It is kept like an imported one, so it
  // can be shelved by the returned id; it has no catalog id. Nothing ties it
  // to a family, so the only limit on how many a signed-in member can add is
  // the field sizes (see requireManualBook).
  addManualBook: t.field({
    type: BookRef,
    authScopes: { inFamily: true },
    args: { input: t.arg({ type: ManualBookInput }) },
    resolve: async (_root, { input }, ctx) => {
      const book = requireManualBook(input);
      const id = await addManualBook(ctx.db, book);
      return {
        id,
        sourceId: null,
        title: book.title,
        authors: book.authors,
        subtitle: book.subtitle ?? null,
        pages: book.pages ?? null,
        releaseYear: book.releaseYear ?? null,
        isbn13: book.isbn13 ?? null,
        isbn10: book.isbn10 ?? null,
        publisher: book.publisher ?? null,
        description: book.description ?? null,
        coverUrl: null,
        seriesName: null,
        seriesPosition: null,
        binding: null,
      };
    },
  }),

  editManualBook: t.field({
    type: BookRef,
    authScopes: { inFamily: true },
    args: { bookId: t.arg.id(), input: t.arg({ type: ManualBookInput }) },
    resolve: async (_root, args, ctx) => {
      const bookId = String(args.bookId);
      const edited = await editManualBook(ctx.db, ctx.familyId!, bookId, requireManualBook(args.input));
      const book = edited ? await getBook(ctx.db, bookId) : undefined;
      if (!book) throw new GraphQLError('Book not found', { extensions: { code: 'NOT_FOUND' } });
      return book;
    },
  }),

  // Fetches the full record for a search hit and keeps it in our own books
  // table, so shelves refer to our id and survive the catalog changing or
  // going away. Importing the same book again returns the same id.
  importBook: t.field({
    type: BookRef,
    authScopes: { inFamily: true },
    complexity: EXPENSIVE,
    args: { sourceId: t.arg.string() },
    resolve: async (_root, args, ctx) => {
      const book = await viaCatalog(() => ctx.books.getById(args.sourceId.trim()));
      if (!book) throw new GraphQLError('Book not found', { extensions: { code: 'NOT_FOUND' } });
      return { ...book, id: await cacheHardcoverBook(ctx.db, book) };
    },
  }),
}));
