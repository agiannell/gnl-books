import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client';
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { SetContextLink } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { HttpLink } from '@apollo/client/link/http';
import { OperationTypeNode } from 'graphql';
import { concatMap, defer, of, tap } from 'rxjs';

export interface ClientOptions {
  /** The Cognito access token, or undefined when signed out. */
  getAccessToken: () => Promise<string | undefined>;
  /** The parent unlock token, or undefined while the app is locked. */
  getParentToken?: () => string | undefined;
  /** Called when the API says the session is no longer valid (any 401). */
  onUnauthenticated?: () => void;
  /** Replaces the global fetch; for tests. */
  fetch?: typeof fetch;
}

// Apollo Server sends the 401 as a GraphQL error when the client accepts
// application/graphql-response+json, and as a bare status otherwise.
function isUnauthenticated(error: unknown): boolean {
  if (ServerError.is(error)) return error.statusCode === 401;
  return CombinedGraphQLErrors.is(error) && error.errors.some((e) => e.extensions?.code === 'UNAUTHENTICATED');
}

const WATCHED = 'watched';

// For an answer no change here can alter and that is costly to ask for. It replaces the default context.
export const NEVER_REREAD = { [WATCHED]: false };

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
export function createApolloClient({ getAccessToken, getParentToken, onUnauthenticated, fetch }: ClientOptions) {
  const expiry = new ErrorLink(({ error }) => {
    if (isUnauthenticated(error)) onUnauthenticated?.();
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
  return new ApolloClient({
    link: ApolloLink.from([rereadAfterChange(), expiry, authorization, new HttpLink({ uri: '/graphql', ...(fetch && { fetch }) })]),
    cache: new InMemoryCache({ typePolicies: { ShelfEntry: { fields: { reads: { merge: false } } } } }),
    defaultOptions: { watchQuery: { context: { [WATCHED]: true } } },
  });
}
