# @gnl-books/graphql

The GraphQL API: a [Pothos](https://pothos-graphql.dev) schema served by Apollo Server 5, running in one AWS Lambda behind CloudFront at `/graphql`. The logic lives in [`@gnl-books/core`](../core); this package is the transport, authentication and validation around it.

## Layout

| File | Role |
|---|---|
| `src/schema.ts` | Assembles the parts in `src/schema/` into the schema. |
| `src/schema/` | Types and resolvers, one file per subject, with input validation and error codes in files of their own. |
| `src/batches.ts` | Loads per-reader fields for all readers at once. |
| `schema.graphql` | The public schema, printed. A test fails when it is out of date; `yarn update:schema` rewrites it. |
| `src/app.ts` | Builds the server and the per-request context factory. Shared by the Lambda and the dev server. |
| `src/lambda.ts`, `src/dev.ts` | Thin wrappers that put `app.ts` behind the Lambda handler or a local HTTP server. They stay thin so local and deployed behavior cannot drift. |
| `src/origin.ts` | In the Lambda, accepts only requests that come through the site. |
| `src/context.ts` | Builds each request's context: who the caller is, which family, whether a parent PIN is unlocked. |
| `src/auth.ts`, `src/identity.ts` | Verifies the Cognito access token; looks up a verified email from Cognito. |
| `src/parentToken.ts` | Signs and verifies the short-lived token that proves a PIN unlock. |

## Authentication and access

1. Every request carries a Cognito **access token** (`Authorization: Bearer …`). A missing or invalid token is rejected with HTTP 401 before any field runs.
2. The token's `sub` is looked up in the database to find the caller's family. A user with no family can only create one or ask to join one.
3. An optional `X-Parent-Token` header, minted after a correct PIN, marks the request as coming from an unlocked parent.

Fields are guarded by scopes (`inFamily`, `noFamily`, `isParent`). The access token carries no email, so the API asks Cognito for the verified email when it needs one; it never accepts an email or an id from the client as proof of anything.

Expected failures come back with a GraphQL error code the web app relies on: `UNAUTHENTICATED`, `FORBIDDEN`, `BAD_USER_INPUT`, `NOT_FOUND`, `CONFLICT`, `LIMIT_REACHED`. Anything else is masked as `INTERNAL_SERVER_ERROR`.

## Logs

Each log line is one JSON object, written by [`core/src/log.ts`](../core/src/log.ts). In AWS they are in the log group `/gnl-books/api`.

Every line has `level`, `event`, `requestId` and `operationName`. `requestId` is the Lambda's request id (the local server makes one up), or null outside a request. `operationName` is null when the operation has no name, or was not yet read when the line was written.

| `event` | `level` | When | Also has |
|---|---|---|---|
| `request_failed` | `error` | A request failed unexpectedly (`INTERNAL_SERVER_ERROR`), one line for each field that reports it. | `error.name`, `code`, `message`, `stack` |
| `catalog_failed` | `error` | A book search or import failed at the catalog. | `error.code` |
| `account_email_failed` | `error` | An account's email could not be stored. The request carries on. | `error.name`, `code`, `message`, `stack` |
| `origin_secret_failed` | `error` | The origin secret could not be read again, so the value already held is used. | `error.name`, `code`, `message`, `stack` |
| `catalog_malformed` | `warn` | A book from the catalog could not be read, and was left out. | `catalogId` |
| `db_retry` | `warn` | A transaction hit a write conflict and is run again. | `attempt`, `error.code` |
| `db_retry_exhausted` | `warn` | A transaction still conflicted on its last attempt. | `attempt`, `error.code` |

For a `SyntaxError`, `error.code`, `message` and `stack` are null: a JSON parse failure quotes the text it could not read.

The alarm "gnl-books API errors logged" counts `error` lines, so a `warn` event never adds to it.

Never add a token, PIN, email, review, name or search text to a line. The writer takes a fixed list of fields; do not pass it a whole error or request.

Two CloudWatch Logs Insights queries to start from. Everything logged for one request:

```
fields @timestamp, level, event, operationName, error.code, error.message
| filter requestId = "<request id>"
| sort @timestamp asc
```

How often each thing happens:

```
filter ispresent(event)
| stats count(*) as lines by event, error.code, bin(1h)
```

## Running locally

```bash
yarn workspace @gnl-books/graphql dev     # http://localhost:4000
```

The dev server needs AWS credentials (it mints a database token and calls Cognito) and these environment variables:

| Variable | Purpose |
|---|---|
| `DSQL_ENDPOINT` | The Aurora DSQL cluster host. |
| `USER_POOL_ID`, `USER_POOL_WEB_CLIENT_ID` | The Cognito user pool and app client whose tokens are accepted. |
| `PARENT_TOKEN_SECRET` | 32+ characters; signs parent-unlock tokens. In the Lambda this comes from Secrets Manager instead. |
| `HARDCOVER_API_KEY` | The Hardcover token for book search. In the Lambda it comes from Secrets Manager. |
| `DSQL_USER` | Optional. Set to `gnl_books_app` to connect as the limited role; otherwise it connects as `admin`. |

To try a change on screen, `yarn demo` at the repo root is simpler and needs none of this. The [web dev server](../web#commands) proxies `/graphql` to this server unless `GNL_BOOKS_API` names another. With `DSQL_ENDPOINT` set to the live cluster, this server reads and writes real data.

## Testing

```bash
yarn test --project packages     # from the repo root
```

`schema.test.ts` exercises resolvers against a hand-built context and mocked core. `access.test.ts` goes through a real Apollo server to prove that unauthenticated and forbidden requests never reach a resolver. Adding a field means updating three test files that mock `@gnl-books/core` by name; the checklist is in [`CLAUDE.md`](CLAUDE.md).
