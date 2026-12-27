import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';

export const SESSION_EXPIRED = 'Your session expired. Sign in again.';
export const UNREACHABLE = 'Couldn’t reach the server. Check your connection and try again.';
export const SERVER_FAULT = 'Something went wrong on our side. Try again in a moment.';

/** A request that never got an answer: offline, timed out, or sign-in unreachable. */
export class NetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

// Codes Apollo Server sets for faults (a bug or an outage); their messages are not meant for readers.
const FAULT_CODES = new Set([
  'INTERNAL_SERVER_ERROR',
  'GRAPHQL_PARSE_FAILED',
  'GRAPHQL_VALIDATION_FAILED',
  'BAD_REQUEST',
]);

export const isConflict = (error: unknown): boolean =>
  CombinedGraphQLErrors.is(error) && error.errors[0]?.extensions?.code === 'CONFLICT';

export const isNotFound = (error: unknown): boolean =>
  CombinedGraphQLErrors.is(error) && error.errors[0]?.extensions?.code === 'NOT_FOUND';

/** What to tell a reader about any error a request or the app raised. */
export function describeError(error: unknown): string {
  if (CombinedGraphQLErrors.is(error)) {
    const [first] = error.errors;
    const code = first?.extensions?.code;
    if (code === 'UNAUTHENTICATED') return SESSION_EXPIRED;
    if (typeof code !== 'string' || FAULT_CODES.has(code)) return SERVER_FAULT;
    return first.message;
  }

  if (ServerError.is(error)) return error.statusCode === 401 ? SESSION_EXPIRED : SERVER_FAULT;

  if (error instanceof NetworkError || error instanceof TypeError) return UNREACHABLE;
  if (error instanceof Error) return error.name === 'ErrorTimeout' ? UNREACHABLE : error.message;
  return String(error);
}
