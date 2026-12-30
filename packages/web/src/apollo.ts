import { ApolloClient, ApolloLink, InMemoryCache, type ObservableQuery } from '@apollo/client';
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { SetContextLink } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { HttpLink } from '@apollo/client/link/http';
import { OperationTypeNode } from 'graphql';
import { concatMap, defer, of, tap } from 'rxjs';
import { MeDocument } from './queries.generated.ts';

export interface ClientOptions {
  /** The Cognito access token, or undefined when signed out. */
  getAccessToken: () => Promise<string | undefined>;
  /** The parent unlock token, or undefined while the app is locked. */
  getParentToken?: () => string | undefined;
  /** Called when the API says the session is no longer valid (any 401). */
  onUnauthenticated?: () => void;
  /** Called when a request is refused and the signed-in user turns out to have no family. */
  onNoFamily?: () => void;
  /** Replaces the global fetch; for tests. */
  fetch?: typeof fetch;
}

// Apollo Server sends the 401 as a GraphQL error when the client accepts
// application/graphql-response+json, and as a bare status otherwise.
function isUnauthenticated(error: unknown): boolean {
  if (ServerError.is(error)) return error.statusCode === 401;
  return CombinedGraphQLErrors.is(error) && error.errors.some((e) => e.extensions?.code === 'UNAUTHENTICATED');
}

const isForbidden = (error: unknown): boolean =>
  CombinedGraphQLErrors.is(error) && error.errors.some((e) => e.extensions?.code === 'FORBIDDEN');

const WATCHED = 'watched';

// For an answer no change here can alter and that is costly to ask for. It replaces the default context.
export const NEVER_REREAD = { [WATCHED]: false };

export const mayReread = (query: ObservableQuery) => query.options.context?.[WATCHED] !== false;

// Saved pages stay usable during a refresh, so a query can be answered from before a change just made.
// Such an answer would undo the change in the cache, and a refetch after the change joins that same request.
function rereadAfterChange() {
  let changesAnswered = 0;
  const countChange = () => void changesAnswered++;

  return new ApolloLink((operation, forward) => {
    // Renewing the unlock changes nothing a query reads, and it happens on almost any click in Settings.
    if (operation.operationType === OperationTypeNode.MUTATION && operation.operationName !== 'RenewParentUnlock') {
      return forward(operation).pipe(tap({ next: countChange, error: countChange }));
    }
    // A one-off read may want the answer from before.
    if (!operation.getContext()[WATCHED]) return forward(operation);
    const { headers } = operation.getContext();
    const ask = (): ReturnType<typeof forward> =>
      defer(() => {
        // The next link adds to these, so a token dropped since the last try would otherwise be sent again.
        operation.setContext({ headers });
        const changesWhenAsked = changesAnswered;
        return forward(operation).pipe(
          concatMap((result) => (changesAnswered === changesWhenAsked ? of(result) : ask())),
        );
      });
    return ask();
  });
}

/**
 * The API is on the same origin at /graphql (CloudFront in production, the Vite
 * proxy in development), so there is no CORS to configure.
 */
export function createApolloClient({
  getAccessToken,
  getParentToken,
  onUnauthenticated,
  onNoFamily,
  fetch,
}: ClientOptions) {
  const expiry = new ErrorLink(({ error }) => {
    if (isUnauthenticated(error)) onUnauthenticated?.();
  });
  // A refusal can mean the user was removed from the family, which the cached `me` cannot say.
  const removal = new ErrorLink(({ error }) => {
    if (onNoFamily && isForbidden(error)) void checkStillInFamily(onNoFamily);
  });
  const authorization = new SetContextLink(async ({ headers }) => {
    const token = await getAccessToken();
    // Read per request, so an unlock (or a lock) takes effect on the very next call.
    const parentToken = getParentToken?.();
    return {
      headers: {
        ...headers,
        ...(token && { authorization: `Bearer ${token}` }),
        ...(parentToken && { 'x-parent-token': parentToken }),
      },
    };
  });
  const client = new ApolloClient({
    link: ApolloLink.from([
      rereadAfterChange(),
      expiry,
      removal,
      authorization,
      new HttpLink({ uri: '/graphql', ...(fetch && { fetch }) }),
    ]),
    cache: new InMemoryCache({ typePolicies: { ShelfEntry: { fields: { reads: { merge: false } } } } }),
    defaultOptions: { watchQuery: { context: { [WATCHED]: true } } },
  });

  async function checkStillInFamily(leave: () => void) {
    try {
      const { data } = await client.query({ query: MeDocument, fetchPolicy: 'no-cache' });
      if (data && !data.me.familyId) leave();
    } catch (error) {
      // The refused request is already on screen; the next refusal checks again.
      console.error('Could not check the family', error);
    }
  }

  return client;
}
