import { gql } from '@apollo/client';
import { describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import { fakeApi } from './fakeApi.ts';

const ME = gql`
  query Me {
    me {
      familyId
    }
  }
`;

describe('the API client', () => {
  it('sends the access token as a bearer token', async () => {
    const api = fakeApi({ Me: { data: { me: { familyId: null } } } });
    const client = createApolloClient({ getAccessToken: async () => 'tok-123', fetch: api.fetch });
    await client.query({ query: ME });
    expect(api.calls).toEqual([{ operationName: 'Me', authorization: 'Bearer tok-123' }]);
  });

  it('asks for a fresh token on every request', async () => {
    const api = fakeApi({ Me: { data: { me: { familyId: null } } } });
    let n = 0;
    const client = createApolloClient({ getAccessToken: async () => `tok-${++n}`, fetch: api.fetch });
    await client.query({ query: ME, fetchPolicy: 'network-only' });
    await client.query({ query: ME, fetchPolicy: 'network-only' });
    expect(api.calls.map((c) => c.authorization)).toEqual(['Bearer tok-1', 'Bearer tok-2']);
  });

  it('sends no authorization header when there is no session', async () => {
    const api = fakeApi({ Me: { data: { me: { familyId: null } } } });
    const client = createApolloClient({ getAccessToken: async () => undefined, fetch: api.fetch });
    await client.query({ query: ME });
    expect(api.calls).toEqual([{ operationName: 'Me', authorization: null }]);
  });

  describe('an expired session', () => {
    const unauthenticated = () =>
      new Response(
        JSON.stringify({ errors: [{ message: 'Invalid or expired token', extensions: { code: 'UNAUTHENTICATED' } }] }),
        { status: 401, headers: { 'content-type': 'application/graphql-response+json' } },
      );

    it('is reported when the API answers 401 with a GraphQL error', async () => {
      const onUnauthenticated = vi.fn();
      const api = fakeApi({ Me: unauthenticated });
      const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch, onUnauthenticated });
      await expect(client.query({ query: ME })).rejects.toThrow();
      expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    });

    it('is reported when the API answers a plain 401', async () => {
      const onUnauthenticated = vi.fn();
      const api = fakeApi({ Me: () => new Response('Unauthorized', { status: 401, headers: { 'content-type': 'text/plain' } }) });
      const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch, onUnauthenticated });
      await expect(client.query({ query: ME })).rejects.toThrow();
      expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    });

    it('is not reported for a refusal or a network failure', async () => {
      const onUnauthenticated = vi.fn();
      const api = fakeApi({
        Me: [
          { errors: [{ message: 'Not authorized', extensions: { code: 'FORBIDDEN' } }] },
          () => {
            throw new TypeError('Failed to fetch');
          },
        ],
      });
      const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch, onUnauthenticated });
      await expect(client.query({ query: ME, fetchPolicy: 'network-only' })).rejects.toThrow('Not authorized');
      await expect(client.query({ query: ME, fetchPolicy: 'network-only' })).rejects.toThrow('Failed to fetch');
      expect(onUnauthenticated).not.toHaveBeenCalled();
    });
  });

  it('posts to /graphql on its own origin', async () => {
    const api = fakeApi({ Me: { data: { me: { familyId: null } } } });
    const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
    await client.query({ query: ME });
    expect(api.urls).toEqual(['/graphql']);
  });
});
