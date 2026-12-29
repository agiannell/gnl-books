import {
  BookSourceError,
  writeLog,
  DateInFutureError,
  NotFinishedError,
  NotReadingAgainError,
  TooManyReadsError,
  ReadConflictError,
  UndoRejectedError,
  UndoRemovalRejectedError,
  ProgressRejectedError,
  StartAfterFinishError,
  type BookSourceErrorCode,
  type ShelfEntry,
} from '@gnl-books/core';
import { GraphQLError } from 'graphql';

export const conflict = (error: Error) => new GraphQLError(error.message, { extensions: { code: 'CONFLICT' } });

const BOOK_SOURCE_FAILURES: Record<BookSourceErrorCode, { code: string; message: string }> = {
  unauthorized: {
    code: 'BOOK_SOURCE_UNAUTHORIZED',
    message: 'Book search is not working: the Hardcover token needs to be renewed',
  },
  rate_limited: { code: 'BOOK_SOURCE_RATE_LIMITED', message: 'Book search is busy. Try again in a moment' },
  timeout: { code: 'BOOK_SOURCE_TIMEOUT', message: 'Book search took too long. Try again' },
  unavailable: { code: 'BOOK_SOURCE_UNAVAILABLE', message: 'Book search is unavailable right now' },
};

/**
 * Runs a catalog call and turns its failure into a coded error the UI can act
 * on. The catalog's own message goes to the logs, not to the caller.
 */
export async function viaCatalog<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!(error instanceof BookSourceError)) throw error;
    writeLog('error', 'catalog_failed', { error: { code: error.code } });
    const { code, message } = BOOK_SOURCE_FAILURES[error.code];
    throw new GraphQLError(message, { extensions: { code, retryAfterSeconds: error.retryAfterSeconds } });
  }
}

export function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}

export function profileNotFound(): GraphQLError {
  return new GraphQLError('Profile not found', { extensions: { code: 'NOT_FOUND' } });
}

export function foundEntry(entry: ShelfEntry | undefined): ShelfEntry {
  if (!entry) throw new GraphQLError('Shelf entry not found', { extensions: { code: 'NOT_FOUND' } });
  return entry;
}

export async function changedEntry(change: () => Promise<ShelfEntry | undefined>, missing = 'Shelf entry not found') {
  let entry: ShelfEntry | undefined;
  try {
    entry = await change();
  } catch (error) {
    if (error instanceof ReadConflictError || error instanceof UndoRemovalRejectedError) throw conflict(error);
    if (error instanceof TooManyReadsError) {
      throw new GraphQLError(error.message, { extensions: { code: 'LIMIT_REACHED' } });
    }
    if (
      error instanceof DateInFutureError ||
      error instanceof NotFinishedError ||
      error instanceof NotReadingAgainError ||
      error instanceof StartAfterFinishError ||
      error instanceof ProgressRejectedError ||
      error instanceof UndoRejectedError
    ) {
      throw badInput(error.message);
    }
    throw error;
  }
  if (!entry) throw new GraphQLError(missing, { extensions: { code: 'NOT_FOUND' } });
  return entry;
}
