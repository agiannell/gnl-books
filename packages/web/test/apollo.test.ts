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

  describe('a query still unanswered when a change is made', () => {
    const CHANGE = gql`
      mutation Change {
        change
      }
    `;
    const RENEW = gql`
      mutation RenewParentUnlock {
        renewParentUnlock
      }
    `;
    const answer = (familyId: string) => ({ data: { me: { familyId } } });

    async function answerAfter(change: typeof CHANGE, read: 'watched' | 'once') {
      let send = () => {};
      const held = new Promise((resolve) => (send = () => resolve(answer('before'))));
      const api = fakeApi({
        Me: [() => held, answer('after')],
        Change: { data: { change: true } },
        RenewParentUnlock: { data: { renewParentUnlock: true } },
      });
      const client = createApolloClient({ getAccessToken: async () => 'tok', fetch: api.fetch });
      const reply =
        read === 'once'
          ? client.query({ query: ME })
          : new Promise<{ data?: unknown }>((resolve) => {
              client.watchQuery({ query: ME }).subscribe((result) => !result.loading && resolve(result));
            });
      await vi.waitFor(() => expect(api.calls).toHaveLength(1));
      await client.mutate({ mutation: change });
      send();
      return (await reply).data;
    }

    it('is asked again without the parent token when the app has locked since', async () => {
      let send = () => {};
      const held = new Promise((resolve) => (send = () => resolve(answer('before'))));
      const api = fakeApi({ Me: [() => held, answer('after')], Change: { data: { change: true } } });
      const parentTokens: (string | null)[] = [];
      let parentToken: string | undefined = 'parent';
      const client = createApolloClient({
        getAccessToken: async () => 'tok',
        getParentToken: () => parentToken,
        fetch: ((url: unknown, init?: RequestInit) => {
          if (String(init?.body).includes('query Me'))
            parentTokens.push(new Headers(init?.headers).get('x-parent-token'));
          return api.fetch(url as string, init);
        }) as typeof fetch,
      });
      client.watchQuery({ query: ME }).subscribe(() => {});
      await vi.waitFor(() => expect(api.calls).toHaveLength(1));
      await client.mutate({ mutation: CHANGE });
      parentToken = undefined;
      send();
      await vi.waitFor(() => expect(parentTokens).toEqual(['parent', null]));
    });

    it('is asked again when a page is watching it', async () => {
      expect(await answerAfter(CHANGE, 'watched')).toEqual(answer('after').data);
    });

    it('keeps its answer when it was a one-off read', async () => {
      expect(await answerAfter(CHANGE, 'once')).toEqual(answer('before').data);
    });

    it('keeps its answer when the change only renewed the unlock', async () => {
      expect(await answerAfter(RENEW, 'watched')).toEqual(answer('before').data);
    });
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
      const api = fakeApi({
        Me: () => new Response('Unauthorized', { status: 401, headers: { 'content-type': 'text/plain' } }),
      });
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
