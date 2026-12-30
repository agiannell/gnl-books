# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Workspace guide for `packages/graphql` (`@gnl-books/graphql`): a Pothos schema served by Apollo Server 5 in one Lambda. Repo-wide rules are in the root `CLAUDE.md`; domain logic lives in `packages/core`.

## Commands

```bash
yarn workspace @gnl-books/graphql typecheck
yarn test --project packages            # from the repo root; add a path or -t "name" for one file or test
yarn workspace @gnl-books/graphql dev   # local server on :4000 (tsx src/dev.ts)
```

`dev` needs AWS credentials (it mints a DSQL token and reads Cognito/Secrets Manager) and these env vars: `DSQL_ENDPOINT`, `USER_POOL_ID`, `USER_POOL_WEB_CLIENT_ID`, plus `PARENT_TOKEN_SECRET` (32+ characters, instead of the secret in Secrets Manager) and `HARDCOVER_API_KEY` (instead of the `gnl-books/app` secret). It connects as `admin` unless `DSQL_USER` is set. The comment in `dev.ts` names `PARENT_TOKEN_SECRET_ARN`; the code reads `CDK_SECRET_ARN` in the Lambda and `PARENT_TOKEN_SECRET` locally. To see a change on screen, use `yarn demo` first (see `packages/web/CLAUDE.md`). The web dev server proxies `/graphql` to this server unless `GNL_BOOKS_API` names another; with `DSQL_ENDPOINT` set to the live cluster, it serves real data.

In the Lambda the environment comes from the stack: `DSQL_ENDPOINT`, `DSQL_USER` (`gnl_books_app`), `USER_POOL_ID`, `USER_POOL_WEB_CLIENT_ID`, `CDK_SECRET_ARN`, `APP_SECRET_ID`, `ORIGIN_SECRET_ARN` (Lambda only: `lambda.ts` will not start without it).

## Architecture

- **All logic is in `src/schema/` and `src/batches.ts`** (types, validators, resolvers, per-request batching). `src/schema.ts` only assembles the parts into `schema` and exports `QUERY_LIMITS`. In `src/schema/`:
  - By subject: `family.ts` (account, family, readers, adults), `shelf.ts` (shelf entries, reads, progress, export), `books.ts` (search, import, books entered by hand), `goals.ts`, `joining.ts` (join requests), `unlocking.ts` (parent PIN). Each adds its root fields with `builder.queryFields` or `builder.mutationFields`.
  - `builder.ts` (Pothos builder, scopes, `QUERY_LIMITS`, `EXPENSIVE`), `validation.ts` (input checks), `errors.ts` (coded errors, and core or catalog errors turned into them).
  - `shelfInputs.ts`, `bookInputs.ts`: the input types that `validation.ts` takes (and the `Shelf` enum), kept apart so that it imports no file that imports it. No two files may import each other in a circle.
  - A new file with types or fields must be imported by `src/schema.ts`, or they may be missing from the schema.
- **A `Profile` field that reads per reader goes through `batches.ts`**, so asking it on every reader takes a fixed number of queries.
- **The public schema is saved in `schema.graphql`.** `test/printedSchema.test.ts` fails when it is out of date; `yarn update:schema` (repo root) rewrites it. Types and fields print in alphabetical order, whatever order the files are imported in.
- `lambda.ts` and `dev.ts` only wire `createApp()` (`app.ts`) to a transport, and must stay that way so local and deployed behavior cannot drift. `app.ts` is the one place the server is assembled; it also turns off the landing page and introspection, and strips stack traces (a Lambda has no `NODE_ENV`).
- **The deployed API accepts only requests that come through the site** (`origin.ts`): `lambda.ts` checks the header CloudFront adds before Apollo sees the request. The check is not in `createApp()`, so the dev server has none, and a test that drives `lambda.handler` must send the header and fake Secrets Manager (`test/lambda.test.ts`).
- **Recent searches are cached in memory** (`cacheSearches` in core, wired in `lazyBookSource`): a repeat within 5 minutes on the same container does not call Hardcover. It holds only the query, options and catalog results, so keep families and users out of it. It does not limit many different queries.
- **Every request has a cost budget** (`QUERY_LIMITS` in `schema/builder.ts`, `@pothos/plugin-complexity`): total cost, depth and breadth. A field costs 1, a list multiplies what is under it by 10, and fields that call Hardcover, check the PIN or ask to join cost `EXPENSIVE` (200), so at most two fit in a request. The check runs as each root field starts, so a refused request reaches no resolver.
- **Every request builds a `Context` (`context.ts`)** in this order: verify the Cognito **access** token (`auth.ts`) → `sub`; look up the family for that `sub`; verify the optional `X-Parent-Token` header (a short-lived HS256 token proving a PIN unlock, `parentToken.ts`) → `isParent`. Identity comes only from the verified token and the database, never from anything else the client sent.
- **The access token has no email.** `ctx.verifiedEmail()` asks Cognito (`AdminGetUser` by `sub`, `identity.ts`), only counts an email Cognito marks verified, and is lazy and cached per request. A user who has a family but no stored email gets it filled in by `backfillAccountEmail` the first time a container sees them (`checkedEmails`, kept by `createApp`). Never take an email from the client.
- **Authorization is Pothos scopes**: `inFamily`, `noFamily`, `isParent` (the last means a valid PIN unlock). A refused field returns `FORBIDDEN` (not an internal error). Resolvers behind `inFamily` use `ctx.familyId!`; the scope is what makes that safe.
- **Error codes are part of the contract the web relies on:** `UNAUTHENTICATED` (HTTP 401, before any field runs), `FORBIDDEN`, `BAD_USER_INPUT`, `NOT_FOUND`, `CONFLICT`, `LIMIT_REACHED`, `QUERY_TOO_COMPLEX` (over the cost budget), `UNLOCK_EXPIRED` (a renewal reached the unlock's maximum lifetime). A plain `Error` becomes a masked `INTERNAL_SERVER_ERROR`, so give expected failures a code.
- **Validation lives here, not in core.** Lengths, ranges and patterns are checked in `schema/validation.ts` helpers (`badInput`, `requireName`, `requireEmail`, …). Their limits are named in `@gnl-books/limits`, which the web app imports too.
- **Join requests:** `requestToJoin` answers `true` whether or not anything was recorded, by design. `joinRequestDenied` is its own root field (not on `me`, which has no id for the web cache to merge into) and is `false` for anyone with a family without querying. `joinRequestExpiresAt` is the same kind of field, and must answer alike whoever was named. `requestToJoin` never answers sooner than one second after its resolver starts, errors included (a badly typed email aside), so give its tests fake timers.

## Adding or changing a field

1. Put the logic in `packages/core` and export it from its `index.ts`.
2. Add the field in its subject's file in `src/schema/` with the right scope, validation, and error codes. If it calls Hardcover or does slow work, give it `complexity: EXPENSIVE`; `test/limits.test.ts` fails if a web query no longer fits under half the limits. Then run `yarn update:schema`.
3. **Update the three test files that mock `@gnl-books/core` by name:** `test/schema.test.ts` (the `vi.hoisted` list, the `vi.mock` return, and the `beforeEach` resets), `test/access.test.ts` (its mock list), and `test/context.test.ts` (its factory returns only what `context.ts` imports). A new core import that is not in the mock is `undefined` at runtime and fails confusingly.
4. Add the unauthenticated case to the table in `test/access.test.ts` (a new field must answer 401 with no data), and a `schema.test.ts` block covering the scope (`FORBIDDEN` when it should be), validation, and the happy path.
5. Add the query or mutation to its feature's `.graphql` file in `packages/web/src/`, run `yarn update:types`, and add its fixtures (see `packages/web/CLAUDE.md`).

## Tests

`schema.test.ts` runs the schema with `graphql()` against a hand-built context and mocked core (the real error classes and PIN rule are kept so tests cannot drift from core). `access.test.ts` goes through a real Apollo server to prove unauthenticated and forbidden requests never reach resolvers or the Hardcover catalog. `context.test.ts` covers token handling, the family lookup, and the email behavior. `identity.test.ts` fakes the Cognito client.
