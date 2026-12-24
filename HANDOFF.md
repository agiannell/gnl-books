# HANDOFF

Written 2026-11-12 for whoever (or whichever Claude account) picks this project up next, and picked up on 2026-12-10 on a new machine and a new Claude account. A Claude account's memory does not carry over, so what it knew is written down here. Read this, then the root `CLAUDE.md`, then the `CLAUDE.md` in the workspace you are touching. `TODO.md` is the owner's local checklist (kept out of git, since the repo is public), `PLAN.md` is the original design, and `REVIEW_SUMMARY.md` is a dated review snapshot. Open work is in [GitHub issues](https://github.com/agiannell/gnl-books/issues).

## What this is, and where it stands

A private family reading tracker at **https://books.gnlfamily.com** (AWS `us-west-2`): a React SPA, a GraphQL Lambda, Aurora DSQL, Cognito. Adults sign in; kids are profiles. **How the family uses it:** children on a shared Mac, each in their own macOS account with a browser that stays signed in; parents on their own phones and at a child's Mac. There is no shared tablet, though `PLAN.md`, `REVIEW_SUMMARY.md` and older specs assume one. It is **deployed and working**. Every merge to `main` deploys (see "Deploy and verify"). What was built through PR #43:

- shelves, search (Hardcover), manual add, book page (rating, review, progress, finish), reading goals, CSV export in Goodreads' format, time zone, parent PIN gate, a Settings page (readers, join requests, goals, time zone, export);
- Radix Themes UI, favicon and apple-touch icon, search relevance ranking, remove-from-shelf;
- the API connecting as a **limited database role**, not `admin`;
- **open sign-up**: a new user makes a family or asks to join one by naming a parent's email; the parent approves or denies in Settings behind the PIN; a denied requester is told.

Unfinished: database backups, alerts and logs; some reliability and accessibility bugs; CI and dependency tooling; features such as a demo mode, rereads and reader editing; and cleanup, including the Alexa leftovers. The [open issues](https://github.com/agiannell/gnl-books/issues) have the detail and priority. Security work is tracked privately.

**Not yet verified live:** approving a join request (tested only in automated tests), and the "Request declined" screen after a deny (the API and migration are deployed; the user planned to click through it).

**Repo state:** every push to `main` deploys, so once its CI run is green, `main` is what runs in production. A red or cancelled run means the previous commit is still live.

## Decisions already made (do not reopen without a reason)

- **Alexa skill, voice-linking in Settings, and the Echo Show widget are shelved** (2026-11-10): voice does not work for kids' voices or kids' devices. Designs stay in `PLAN.md`. Remnants in the code and database (`alexa_devices`, `alexa_person_id`, `ProgressSource` ALEXA/WIDGET) are due for removal (#111). Do not list Alexa work as next steps.
- **No Goodreads import acceptance test.** The CSV export is a pass-through of Goodreads' columns; if a future import fails, adjust then.
- **The shared `github-deploy` IAM role's trust policy stays as is** (it is shared with other projects; the owner chose not to tighten it).
- **Sign-up is open on purpose**, so the app can be shown to others. Joining a family needs a parent's approval behind the PIN. Safeguards: `MAX_FAMILIES` = 100, 5 open requests per family, requests last 7 days, and asking never reveals whether an email belongs to a family.
- **The web UI is Radix Themes with plain CSS**, because the CSP forbids inline `<style>` and nonces are impossible on static CloudFront. No CSS-in-JS; avoid Radix portals/scroll-lock components.
- **The API reads the caller's email from Cognito (`AdminGetUser`)**, because the access token it verifies has none. Never trust an email from the client.
- **Latest major versions by default**, with a stated reason for any pin (TypeScript `~6.0.3`, `@types/node` 24, React Router 8.5.1).
- **No id or email from the client is trusted.** Identity comes from the verified token and the database, and every query is scoped by `familyId` in the data layer.

## How the owner likes to work with Claude

- **Ask before anything outward-facing:** deploying, pushing, opening PRs, creating AWS resources, sending email, deleting data. The usual loop is: branch, implement with tests (and mutation checks), update docs, the owner says "commit and open PR", then Claude verifies live from logs.
- **What gets built.** The owner approves features with the `approved` label. The principal engineer chooses low and medium risk technical work without asking. High risk technical work needs the owner first. So does anything that costs money, needs a new cloud resource or needs the owner's time.
- **Exception: `agent-ready` issues.** Only the principal engineer adds `agent-ready`, once a spec is written. For such an issue (labelled `agent-working` once claimed), agents may push a `claude/` branch and open a PR without asking. All other work keeps the rule above: ask first. The label does not cover creating AWS resources, deploying outside CI, sending email or deleting data: ask before those, always.
- **Who merges:** `main` is protected, so every change needs a PR with the `check` job green, the owner's included. The principal agent merges low and medium risk PRs after an independent review and green CI. The owner merges high risk ones. High risk means `infra/`, `db/`, `.github/`, sign-in, the parent PIN and join requests. **Merging deploys to production** (the automatic-deploy PR), so Claude then verifies live from logs.
- **Brief what/why above every file edit.** Use the Write/Edit tools for file contents, never shell heredocs or redirects (shell is for commands, git and scaffolders). One file per call.
- **Install with `yarn add`** (never hand-typed versions), and use official scaffolders. For a workspace add use `--registry https://registry.npmjs.org` (see the registry trap below).
- **Keep the repo free of AWS account ids, hosted-zone ids and personal details** (it is public). Use placeholders; tests use the fake account `111111111111`.
- **Critical examination:** say what is wrong or risky rather than agreeing. Report failures with output; state what was skipped. Mutation-check tests (break the code, see it fail, restore).
- Commit messages and PR descriptions end with the attribution lines the session specifies.

## Access and environment

- **AWS:** `zsh -ic 'assume agiannell >/dev/null 2>&1; <aws or cdk command>'`. Each Bash call is a fresh shell, so the `assume` goes inside every call. Prefer `--query` so account ids are never printed. Read-only calls are fine; ask before anything that changes the account.
- **An auto-mode permission classifier may refuse** applying migrations to the production cluster, creating a scratch DSQL cluster, and granting IAM changes. Do not work around it. The tested alternative for database work is a **throwaway local Postgres** (recipe in `packages/core/CLAUDE.md`): it reproduces the cluster's generated `schema.ts` exactly and runs `joinRequests.live.test.ts`. Migrations reach production through the deploy's runner.
- **GitHub:** use the GitHub MCP tools for PRs, issues and reviews, not the `gh` CLI (the owner's preference; `gh` is not signed in on the current machine). `git push` works over SSH.
- **Yarn registry trap:** Yarn 1 in a workspaces repo ignores the project `.npmrc` and reads `~/.yarnrc`, which on the owner's machine points at a private Artifactory mirror. The project `.yarnrc` fixes root commands; a `yarn workspace <ws> add` still needs `--registry https://registry.npmjs.org`. CI fails the build if `yarn.lock` contains a non-public host. A workspace `add` can also leave `node_modules` without vitest; `yarn install --frozen-lockfile` restores it.
- **Node 24.22 locally** (it was 24.12, which is why the web tests use happy-dom: `jsdom` 31 needs 24.15+).

## State that lives outside the repo

- **Secrets Manager `gnl-books/app`** (hand-made, never touched by CDK): JSON with key `hardcoverApiKey`, the Hardcover token. Never put the token through chat or the repo. The API cannot work without this secret. **`gnl-books/cdk`** is stack-owned (`parentTokenKey`, the PIN-unlock signing key).
- **GitHub:** repo secret `AWS_DEPLOY_ROLE_ARN` (contains the account id), environment `production`, one workflow `ci.yml` (checks on push/PR, then deploys on push to `main`).
- **Cognito user pool** `gnl-books` (RETAIN, deletion protection): two real adult users; the throwaway sign-up from join-request testing was deleted on 2026-12-11. The second adult was created by hand and has not signed in yet (`FORCE_CHANGE_PASSWORD`); temporary passwords expire, so it may need a resend (`admin-create-user --message-action RESEND`). A user created by hand (`admin-create-user`) with no `accounts` row would bootstrap its **own** family on first sign-in; link such a user with one `accounts` row (their `sub`, the family id) instead.
- **Cognito ids are duplicated by hand** into `packages/web/src/config.ts`. If the pool or client is ever recreated, update that file.
- **`infra/cdk.context.json`** is gitignored (its keys contain the account id). Synth recreates it with a Route 53 lookup.
- **The `aws-foundation` repo** (sibling, its own stack) owns the `*.gnlfamily.com` CloudFront certificate this stack reads from SSM (`/foundation/certificate/gnlfamily-wildcard`) and the account's budget alert. It must be deployed, and the parameter must exist, before a gnl-books change that uses it is merged.
- The DSQL cluster is the only copy of the data; there is **no backup plan yet** (#104). The cluster and the pool are RETAIN with deletion protection.

## Deploy and verify

1. Merge to `main`. `ci.yml` runs the checks on that commit, then its `deploy` job deploys it (web build, `cdk diff`, `cdk deploy`, about 3 minutes). Deploys never overlap; if several merges land during one, only the newest waiting run goes ahead (it contains the others) and the skipped runs show as cancelled. To re-deploy, use **Actions → CI → Run workflow** on `main`, never "Re-run jobs" on an older run: that would deploy the older commit, and the deploy job refuses any commit that is no longer the head of `main`.
2. Local fallback, with the owner's go-ahead: `yarn typecheck && yarn test && yarn build:web && cd infra && yarn cdk diff && yarn cdk deploy` under `assume`.
3. Verify from logs (no sign-in needed): the migration runner's log (`/aws/lambda/<MigrationRunner function>`) shows `applying NNNN_…` and `applied N migration(s)`; the API function's log has no `ERROR`/`denied`/`42501`/`AccessDenied`; the API role's policy has `dsql:DbConnect` (not admin). Anything needing a signed-in user (the browser flows) the owner checks and reports.
4. A new migration is applied by the runner on deploy, so the API briefly runs old code against the new schema; write migrations additively (nullable columns, new tables).

Incident to know about: on 2026-11-11 a GitHub Actions outage left runs queued with no jobs for hours and ended one deploy run in `startup_failure`; the workflow files were fine. If a deploy "doesn't start", check githubstatus.com and the repo's Actions tab before suspecting the workflow, then re-run once healthy.

## Gotchas learned the hard way

- DSQL: one DDL statement per transaction and per migration file; `create index async`; `GRANT USAGE ON SCHEMA public` is unsupported (and not needed); transactions re-run on conflicts, so they must be idempotent; count-then-insert caps can overshoot slightly.
- Temporary STS credentials come back **tab-separated**; splitting them on spaces silently produces a bad token (this once looked like a DSQL limitation).
- Apollo: a `family { … }` query without `id` replaces the cached object, and a fake reply missing a queried field returns no data. Refetching must not swap a page for a spinner (it resets the screen).
- `type="email"` inputs block submit with the browser's own message; the join form uses `noValidate` so the app's message shows.
- Tests that mock `@gnl-books/core` by name exist in three files in `packages/graphql/test`; a new core import must be added to all three mocks.
- Mutation checks need care: macOS `sed` lacks the `0,/re/` address form (the mutation silently does nothing, so check the file changed), and a mutation that a test cannot observe means the test is weak, not that the code is fine.
- `Intl.supportedValuesOf` is used at import time in the web app and in core (`TIMEZONES`).
- The two zsh traps in this setup: `$VAR` holding a command with arguments is not word-split (use a function), and `$ACCT:cluster` is read as a modifier (use `${ACCT}`).

## Suggested first steps

1. Read the [open issues](https://github.com/agiannell/gnl-books/issues). Build the `agent-ready` ones as small PRs, one per issue, `priority:high` first.
2. Ask the owner whether they verified approving a join request and the "Request declined" screen.
3. When touching web code, first read `packages/web/CLAUDE.md` (CSP limits, cache rules, test fixtures); for API changes, `packages/graphql/CLAUDE.md` (the three mock files).
