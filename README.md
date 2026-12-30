# gnl-books

A reading tracker for a family. Adults sign in; kids are reader profiles under the family, so each person has their own shelves, ratings, reviews, progress and yearly goal. Live at <https://books.gnlfamily.com>.

Sign-up is open so the app can be shown to others. A new user either creates a family or asks to join an existing one by naming the email an adult in that family signs in with; a parent approves the request in Settings, behind the parent PIN.

## What it does

- Shelves per reader: Want to read, Reading now, Read (the export uses Goodreads' own shelf names).
- Book search through [Hardcover](https://hardcover.app), plus manual add for books it does not have.
- Rating, review, page progress, start and finish dates; yearly reading goals.
- A parent PIN that gates sensitive actions (managing readers, join requests, removing books).
- Export to a CSV in Goodreads' format: up to 10,000 books for a reader, and fewer if long reviews would make the API's answer over 5 MB (Lambda allows 6 MB). Over either limit, Settings says so.

## How it fits together

```
 browser ──► CloudFront ──┬─► S3                       the React SPA (packages/web)
 (Cognito sign-in)        └─► /graphql ─► Lambda       Pothos + Apollo Server (packages/graphql)
                                              │
                                              ▼
                                   packages/core ──► Aurora DSQL
                                   (domain logic)    (+ Hardcover API for search)
```

The site and the API share one CloudFront distribution, so there is no CORS. Every query is scoped to the caller's family in the data layer; nothing the client sends is trusted as an identity.

| Path | What it is |
|---|---|
| [`packages/web`](packages/web) | The single-page app: React, Vite, Radix Themes, Apollo Client. |
| [`packages/graphql`](packages/graphql) | The GraphQL API, served from one Lambda. |
| [`packages/core`](packages/core) | Domain logic, Kysely queries, the database connection, the Hardcover client, CSV export. |
| [`packages/limits`](packages/limits) | Validation limits shared by the web app, the API and `core`. |
| [`packages/demo`](packages/demo) | The app on your machine with a made-up family. Never deployed. |
| [`infra`](infra) | The AWS CDK app: database, migration runner, site, auth, API. |
| [`db/migrations`](db/migrations) | SQL migrations, applied by the deploy. |

Stack: TypeScript, Yarn workspaces, Vitest, AWS CDK, Aurora DSQL, Cognito, Lambda, CloudFront.

## Getting started

You need Node 24 (see `.nvmrc`) and Yarn 1 (classic).

```bash
yarn install
yarn typecheck     # type-check every workspace
yarn test          # all unit tests (no AWS needed)
yarn build:web     # build the SPA; required before any CDK synth, diff or deploy
```

`yarn install` also sets up a pre-commit hook for the staged files: an oxlint error stops the commit (a warning doesn't), and Prettier formats them before they are committed. CI does not check lint or formatting. To run either over the whole repo: `yarn lint` and `yarn format` (`yarn format:check` only reports).

Run Vitest from the repo root only; the workspaces have no `test` script of their own. Tests named `*.live.test.ts` need a real database and skip themselves unless one is configured (CI runs them against a Postgres of its own); see [`packages/core`](packages/core#testing).

### Trying it without an account: the demo

```bash
yarn demo                              # http://localhost:4321, Ctrl+C to stop
```

It runs the real web app, API, domain code and migrations on your machine, signed in as a made-up family. It needs no AWS access, account, secret or installed database. Changes are kept until it stops, and each start brings back the same family.

- **Parent PIN:** `1234`.
- **A new family:** open <http://localhost:4321/?as=newcomer> to be someone with no family yet. Create one, or ask to join the demo family with the email `robin@demo.example`, then go back with <http://localhost:4321/?as=parent> and approve or deny the request in Settings. The choice is kept per tab, so both can be open at once.
- **Search** finds a short list of made-up books by title, author or ISBN. Try `marsh` or `wren`; `zzz` finds nothing.

Only sign-in, the database (Postgres in the Node process, through [PGlite](https://pglite.dev)), the email lookup and the Hardcover search are replaced; see [`packages/demo`](packages/demo/src). So the demo **cannot prove** anything about:

- Aurora DSQL's write conflicts, or its other differences from Postgres (its limits and unsupported SQL, for example)
- the API's limited database role
- Cognito sign-in, sessions and expiry
- Hardcover's results, errors and covers
- the site's content security policy

### Running the web dev server

For most changes, use the demo above. The dev server is for what needs a real sign-in, and first needs [a copy of the sign-in settings](packages/web#configuration):

```bash
yarn workspace @gnl-books/web dev      # http://localhost:5173
```

It proxies `/graphql` to an API on this machine (see [`packages/graphql`](packages/graphql#running-locally)). To use the deployed one, set `GNL_BOOKS_API=https://books.gnlfamily.com`: the session then reads and writes the real data under your real sign-in. A local API connected to the live database does too.

## Deploying

Every push to `main` deploys from GitHub Actions once the checks pass for that commit (typecheck, tests, web build, synth, then `cdk diff` and `cdk deploy`), so merging a PR deploys it. **Actions → CI → Run workflow** on `main` re-runs a deploy. The migration runner applies new migrations as part of the deploy. See [`infra`](infra) for what the stack contains and the secrets it expects.

## Documentation

Open work is in [GitHub issues](https://github.com/agiannell/gnl-books/issues).

| File | Contents |
|---|---|
| [`HANDOFF.md`](HANDOFF.md) | Current state, decisions already made, access, deploy and verify runbook. Start here when picking the project up. |
| [`PLAN.md`](PLAN.md) | The original design: schema, API, auth, build order. The Alexa and Echo Show parts are shelved. |
| [`REVIEW_SUMMARY.md`](REVIEW_SUMMARY.md) | A whole-app review, as of 2026-11-12. |
| [`CLAUDE.md`](CLAUDE.md) | Conventions and traps for AI coding assistants; also a dense reference for people. Each workspace has one too. |

## Status

Deployed and in use. An Alexa skill and an Echo Show widget were planned and are shelved; the web app is the only client.

## License

MIT.
