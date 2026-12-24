import type { Db } from '@gnl-books/core';
import { createServer } from '@gnl-books/graphql/src/app';
import type { TokenVerifier } from '@gnl-books/graphql/src/auth';
import { buildContext } from '@gnl-books/graphql/src/context';
import type { EmailLookup } from '@gnl-books/graphql/src/identity';
import { createParentTokens } from '@gnl-books/graphql/src/parentToken';
import { demoCatalog } from './catalog';
import { DEMO_PEOPLE } from './people';

// Not a secret: it signs unlocks for a made-up family on this machine only.
const PARENT_TOKEN_KEY = 'demo-parent-token-key-not-a-secret';

const demoVerifier: TokenVerifier = {
  async verify(token) {
    const person = Object.values(DEMO_PEOPLE).find((p) => p.token === token);
    if (!person) throw new Error('Not a demo token');
    return { sub: person.sub };
  },
};

const demoEmails: EmailLookup = {
  async verifiedEmail(sub) {
    return Object.values(DEMO_PEOPLE).find((p) => p.sub === sub)?.email ?? null;
  },
};

/** The app's real GraphQL server, with stand-ins for Cognito and Hardcover. */
export function createDemoApi(db: Db) {
  const parentTokens = createParentTokens(PARENT_TOKEN_KEY);
  return {
    server: createServer(),
    context: (authorization: string | undefined, parentToken?: string | undefined) =>
      buildContext({
        db,
        verifier: demoVerifier,
        emails: demoEmails,
        parentTokens,
        books: demoCatalog,
        authorization,
        parentToken,
      }),
  };
}
