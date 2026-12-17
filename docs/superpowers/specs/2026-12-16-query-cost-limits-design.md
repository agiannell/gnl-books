# Query cost limits for the GraphQL API

Approved approach for the P0 "Limit GraphQL query cost" (`REVIEW_TODO.md`, review item 2.8), plus "Disable introspection" (review item 6).

## Why

Sign-up is open, so anyone can get a token. The API accepts any request a signed-in user sends, however large. One request can repeat `searchBooks` under many aliases; each search asks Hardcover for two pages with up to two retries each, so one request can make 100+ calls on the family's single Hardcover key, risking a rate limit or block that breaks search for the family, and Lambda time. The aim is to stop a stranger or a buggy client from doing that in one request, not to defend against a determined attacker.

## Goals

- One request cannot trigger more than a couple of Hardcover calls' worth of searches or imports, or more than a couple of PIN checks.
- Depth, breadth (fields per request) and total cost are bounded, which also bounds the family-wide shelves query.
- The schema cannot be read by introspection.
- Every request the web app makes today passes, with room to spare.

## Non-goals

- Limiting how many requests an account sends over time: that is the separate "Search abuse" P0 (rate limiting or caching, which needs stored state).
- Guarding the parser against giant documents (token limits). A request must be signed in before the API does real work, and CloudFront/Lambda cap the body size.

## Approaches

- **A. `@pothos/plugin-complexity` (chosen).** Same author as the schema builder; each field declares its cost where it is defined; the server enforces total cost, depth and breadth. Several `searchBooks` aliases add up and are refused before any resolver runs.
- **B. GraphQL Armor.** Generic depth/alias/token/cost limits as an Apollo plugin. Cannot tell an expensive field from a cheap one, so capping searches means capping all aliases; pulls in Envelop.
- **C. A hand-written validation rule.** No dependency, but cruder for the family-wide query and ours to maintain.

## Design

- Add `@pothos/plugin-complexity` to `packages/graphql` (from the public registry; check `yarn.lock` for mirror hosts).
- Defaults: each field costs 1; a list field multiplies what is under it by a default multiplier, tuned so the family-wide query (20 readers max, `MAX_PROFILES`) is priced as expensive but still allowed for the app's own Settings queries.
- Expensive fields get a high fixed cost so that **at most two of them fit in one request**: `searchBooks` and `importBook` (Hardcover), `unlockParent` (the scrypt PIN check). The web app uses one per request.
- Limits on depth, breadth and total cost, set above the app's largest request: today the deepest is 4 levels (`BookPage`, `ProfilePage`, `SearchShelf`, `SettingsGoals`) and the largest is 23 fields (`ProfilePage`).
- A refused request gets a `GraphQLError` with its own code (e.g. `QUERY_TOO_COMPLEX`) and a plain message ("This request asks for too much at once"), not a masked internal error. The web app shows a coded message as written.
- Introspection: graphql's `NoSchemaIntrospectionCustomRule` in Apollo's `validationRules` (`app.ts`), always on, since the API has no other client that needs it. A `__typename` still works.

## Tests

- Every operation in `packages/web/src/queries.ts` passes the limits, run through the real schema (a guard like `test/queries.test.ts`, so a new query that breaks a limit fails CI).
- Three `searchBooks` aliases are refused with the new code and make no Hardcover call; two are allowed. The same for `importBook` and `unlockParent`.
- A request past the depth or breadth limit is refused.
- An introspection query (`__schema`) is refused; `__typename` is not.
- Mutation-check the limits and the costs.

## Left to the builder

The exact numbers (multiplier, costs, limits) within the rules above, and the error message wording.
