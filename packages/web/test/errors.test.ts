import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { describe, expect, it } from 'vitest';
import { describeError, NetworkError, SERVER_FAULT, SESSION_EXPIRED, UNREACHABLE } from '../src/errors.ts';

const graphqlError = (message: string, code?: string) =>
  new CombinedGraphQLErrors({ errors: [{ message, ...(code && { extensions: { code } }) }] });

const serverError = (status: number) =>
  new ServerError('Response not successful', { response: new Response('', { status }), bodyText: '' });

describe('describeError', () => {
  it('passes on a message the API wrote for people', () => {
    expect(describeError(graphqlError('Profile not found', 'NOT_FOUND'))).toBe('Profile not found');
    expect(describeError(graphqlError('Incorrect PIN', 'PIN_INCORRECT'))).toBe('Incorrect PIN');
  });

  it('says the session expired when the API rejects the token', () => {
    expect(describeError(graphqlError('Invalid or expired token', 'UNAUTHENTICATED'))).toBe(SESSION_EXPIRED);
    expect(describeError(serverError(401))).toBe(SESSION_EXPIRED);
  });

  it('hides the detail of a fault on the server', () => {
    expect(describeError(graphqlError('Internal server error', 'INTERNAL_SERVER_ERROR'))).toBe(SERVER_FAULT);
    expect(describeError(graphqlError('Cannot query field "x"', 'GRAPHQL_VALIDATION_FAILED'))).toBe(SERVER_FAULT);
    expect(describeError(graphqlError('Family not found'))).toBe(SERVER_FAULT);
    expect(describeError(serverError(502))).toBe(SERVER_FAULT);
  });

  it('says the server could not be reached when the network fails', () => {
    expect(describeError(new TypeError('Failed to fetch'))).toBe(UNREACHABLE);
    expect(describeError(new NetworkError('Couldn’t reach sign-in'))).toBe(UNREACHABLE);
    const timeout = new Error('Network timed out');
    timeout.name = 'ErrorTimeout';
    expect(describeError(timeout)).toBe(UNREACHABLE);
  });

  it('keeps the message of an error raised in the app itself', () => {
    expect(describeError(new Error('The API sent no file'))).toBe('The API sent no file');
    expect(describeError('boom')).toBe('boom');
  });
});
