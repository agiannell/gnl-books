import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client';
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { SetContextLink } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { HttpLink } from '@apollo/client/link/http';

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
    link: ApolloLink.from([expiry, authorization, new HttpLink({ uri: '/graphql', ...(fetch && { fetch }) })]),
    cache: new InMemoryCache(),
  });
}
