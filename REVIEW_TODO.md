# Review — task list

The tasks from [`REVIEW_SUMMARY.md`](REVIEW_SUMMARY.md) (section numbers in brackets), so they can be ticked off and turned into PRs.
Size: **S** is under an hour, **M** is a session, **L** is several sessions. **(verify)** means confirm the problem before fixing it.

## P0 — fix soon (bugs and risk)

- [x] **Search add moves shelved books** (S/M) [2.1]
  - Mark hits already on the reader's shelf in search ("On Sam's shelf: Read"); shelf buttons wait until the shelf has loaded.
  - Ask before a move back (Read → Reading now → Want to read); forward moves need no confirmation.
  - Files: `web/src/SearchPage.tsx`, `web/src/shelfMoves.ts`, `web/src/queries.ts`. The API is unchanged.
- [x] **Session expiry and network errors** (M) [2.2]
  - Cognito refusing the refresh token (checked again after any 401) clears the session; the sign-in card says "Your session expired. Sign in again." and returns to the same page.
  - A network failure never signs anyone out: it says the server could not be reached, with Try again on every page that loads a query.
  - Files: `web/src/errors.ts` (`describeError`), `web/src/auth.ts`, `web/src/apollo.ts`, `web/src/AuthGate.tsx`, `ErrorAlert` in `web/src/ui.tsx`. The API is unchanged.
- [x] **Route error element** (S) [2.2]
  - A page that crashes while rendering shows "Something went wrong" with Go home and Reload, inside the frame; a crash in the frame itself shows the same card on its own.
  - Files: `web/src/RouteError.tsx`, `web/src/routes.tsx`.
- [x] **Stop kids locking parents out** (M) [2.3]
  - Book pages no longer have a PIN box: while locked, "Remove from shelf" says a parent can unlock in Settings and links there; after unlocking, Back shows the Remove button (`RemoveFromShelf.tsx`).
  - A separate counter for book-page tries was dropped: it needs a migration and leaves Settings' family lock as it is. Design: `docs/superpowers/specs/2026-12-16-remove-without-pin-box-design.md`.
- [x] **Strict TypeScript in web** (S/M) [2.4]
  - It was already strict: TypeScript 6 turns `strict` on by default, so nothing failed. Both web tsconfigs now set `strict` and `noImplicitReturns` explicitly, so the `~5.9` fallback (strict off by default) cannot silently drop them.
  - Kept web's own config rather than extending `tsconfig.base.json`, which targets Node (`NodeNext`, no DOM).
- [x] **Guard `Intl.supportedValuesOf`** (S) [2.10] — closed without a code change (2026-12-16).
  - Not needed: the web build uses Vite's default target (Safari 16.4+, Chrome 111+, Firefox 114+), and Safari has had `Intl.supportedValuesOf` since 15.4, so every browser the bundle supports has it. The `core` call runs on the Node 24 Lambda.
  - Revisit only if `build.target` is lowered for older browsers.
- [x] **Limit GraphQL query cost** (M) [2.8]
  - `@pothos/plugin-complexity` with `QUERY_LIMITS` (complexity 500, depth 10, breadth 100) in `graphql/src/schema.ts`. `searchBooks`, `importBook` and `unlockParent` cost 200 each, so at most two fit in one request; past a limit the request gets `QUERY_TOO_COMPLEX` before any resolver runs.
  - `graphql/test/limits.test.ts` checks every web query stays under half of each limit. Design: `docs/superpowers/specs/2026-12-16-query-cost-limits-design.md`.
- [x] **Search abuse** (M) [2.8]
  - A repeated search (ignoring case and extra spaces) is answered from memory for 5 minutes, at most 200 searches held (`core/src/books/searchCache.ts`, wired in `lazyBookSource`).
  - Not covered: many different queries are not limited (that needs a per-family limit in shared storage), and each Lambda container has its own cache, so a repeat on another container calls Hardcover again.
- [x] **Disable introspection** (S) [6]
  - `NoSchemaIntrospectionCustomRule` in the server's `validationRules` (`graphql/src/app.ts`), everywhere, since the web app is the only client. `__typename` still works.
- [x] **CSV formula injection** (S) [6]
  - `field()` in `core/src/csv.ts` puts a `'` in front of any text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return, before quoting. Numbers are not touched.
  - Accepted: a review starting with "- " shows the `'` after a Goodreads import.
- [ ] **Retry the single-statement writes** (S) [6]
  - Wrap `setFamilyTimezone` (`core/src/families.ts`) and `denyJoinRequest` (`core/src/joinRequests.ts`) in `withTransaction`.
- [x] **Renew-at-cap error** (S) [6]
  - `issue()` in `graphql/src/parentToken.ts` throws `UNLOCK_EXPIRED` when the cap passes during a renewal, and "Family not found" is `NOT_FOUND`. A renewal sent after the cap is still `FORBIDDEN`.
- [x] **Duplicate `addToShelf` race** (S) [6]
  - On `23505` from an attempt that inserted, `addToShelf` (`core/src/shelf.ts`) runs its transaction once more, finds the entry and returns it, moving it if the other shelf was asked for. How DSQL itself reports this race has not been checked against the cluster.

## P1 — configuration

- [ ] **Web config from env** (M) [3]
  - Cognito region, pool id, client id and hosted-UI URL from `VITE_*` env (`web/src/config.ts`).
  - Fill it from stack outputs in the deploy job (`ci.yml`), or have the stack write `config.json` into the site.
- [ ] **Dev proxy target from env** (S) [3]
  - `web/vite.config.ts`, so local dev can point at something other than production.
- [ ] **Infra config module** (M) [3, 8]
  - Add `infra/config.ts` reading CDK context: domains, region, hosted-UI prefix, dev port, secret names, throttle, memory/timeouts, token lifetimes, resource-name prefix.
  - Update the infra tests and `ci.yml` to use it.
- [ ] **One dev port** (S) [3]
  - Shared between `LOCAL_DEV_URL` and `vite.config.ts`.
- [ ] **Shared limits module** (M) [3]
  - One source for the PIN pattern, name/emoji/review/query/title/email lengths, goal limits and request lifetime.
  - Used by `graphql/src/schema.ts` validation and the web forms; remove the web copies.
- [ ] **Named validation constants** (S) [3]
  - Replace the inline numbers in `graphql/src/schema.ts` (60, 200, 1000, 2100).
- [ ] **One date formatter** (S) [3]
  - A single locale choice, shared by `format.ts`, `JoinRequestsSection.tsx` and `PinForm.tsx`.
- [ ] **Cover host check** (S) [3]
  - Check it in `web/src/Cover.tsx` to match the CSP.

## P1 — operations and CI

- [ ] **Alarms** (M) [2.6, 8]
  - CloudWatch alarms and an SNS topic with an email subscription for GraphQL Lambda errors/duration/throttles, API 5xx/429, and the migration runner.
- [ ] **Log retention** (S) [2.6]
  - On both Lambdas, plus API Gateway access logs.
- [x] **Budget alert** (S) [2.6]
  - An AWS Budget with a small threshold. Covered account-wide by the `aws-foundation` stack ($10/month).
- [ ] **DSQL backup plan** (M) [2.7] **(verify)**
  - What DSQL supports: AWS Backup or a snapshot.
  - Write a restore runbook.
- [x] **Deploy workflow guards** (S) [8]
  - A `concurrency` group for deploys (`ci.yml`, `deploy-production`): one in progress is never cancelled; a newer push replaces one still waiting.
  - `timeout-minutes` on the jobs.
  - The lockfile host check runs in the `check` job the deploy depends on.
  - Only the head of `main` deploys, so "Re-run jobs" on an older run cannot roll production back.
- [ ] **Diff review before deploy** (M) [8]
  - Run `cdk diff` on PRs (needs read-only creds).
  - ~~Gate deploys on a green `test.yml` for the same commit.~~ Done: the deploy job `needs` the checks in the same run.
- [ ] **Lint and format** (M) [8]
  - oxlint across all workspaces, plus a formatter (Prettier or Biome) and `.editorconfig`.
  - Root `lint`/`format` scripts, run in CI.
- [ ] **Dependency updates** (S) [8]
  - Dependabot for npm and GitHub Actions; pin actions by commit SHA.
- [ ] **API bypass** (S) [8]
  - Disable the default `execute-api` endpoint so the API is reachable only through CloudFront.
- [ ] **Open sign-up protections** (M) [8]
  - Move Cognito email to SES.
  - Consider Cognito threat protection or WAF rate rules on sign-up.

## P1 — UX

- [ ] **Header** (M) [4]
  - Show the current reader, with a switch, plus a Settings link and "Signed in as …".
  - Confirm sign out (`web/src/App.tsx`).
- [ ] **Route changes** (S) [4]
  - Scroll restoration, focus on the page heading, and per-route `document.title`.
- [ ] **Book page feedback** (M) [4]
  - Success feedback after each edit.
  - Show server errors inside the panel that caused them.
  - Give each panel its own busy state (`web/src/BookPage.tsx`, `useEdit`).
- [ ] **Review box** (S) [4]
  - Stop it remounting after save (`BookPage.tsx:248`); add a character counter.
- [ ] **Cached pages** (S) [4]
  - Show cached data without a spinner (`ProfilePage.tsx`, `BookPage.tsx`, settings sections).
- [ ] **Confirmations** (S) [4]
  - Confirm approving a join request (and say what it grants), denying, and removing a goal.
- [ ] **Join request status** (M) [4]
  - Remember a sent request across reloads (from the API).
  - Poll automatically, and say "still waiting" on Check again.
- [ ] **Consistent copy** (S) [4]
  - Shelf labels ("Read" everywhere).
  - Explain "This reader is a parent" and "Move to Read" vs "I finished it".
  - "Welcome" for new users.
  - Hide Progress/Finish on To-read.
- [ ] **Persistent search** (S) [5]
  - Keep it in the URL (`?q=`); after adding, link to the book.

## P2 — features

- [ ] **Edit a reader** (M) [2.9, 5]
  - Name, emoji, colour, parent flag: `updateProfile` in core and the API, plus a Settings UI.
- [ ] **Edit dates and re-reads** (M) [2.9, 5]
  - Edit start and finish dates, and record a re-read (`readCount`).
- [ ] **Shelf sorting and paging** (M) [5]
  - Sort and filter shelves (title, author, date, rating).
  - Paginate, or group by year, the Read shelf (`core/src/shelf.ts` `listShelf`).
- [ ] **Undo** (S) [5]
  - For "Move to" and remove.
- [ ] **Manual books** (M) [5]
  - Edit a manually added book; add subtitle, publisher and description to manual add; show tags.
- [ ] **Progress display** (S/M) [5]
  - A percentage on shelf cards, plus a short progress history on the book page.
- [x] **Goal prompt** (S) [5]
  - From a reader's page when they have no goal.
- [ ] **Remove an adult** (M) [5]
  - Parent-only, behind the PIN.
- [ ] **Join request notices** (M) [5]
  - Email the parent about a join request (needs SES); show when a request expires.
- [ ] **Home screen polish** (S) [5]
  - Web app manifest and `theme-color` (Android home screen).
- [ ] **Dark mode** (S) [5]
  - A toggle, kept per device.
- [ ] **Time zone picker** (S) [4, 5]
  - Searchable, or grouped by region.

## P2 — code health

- [ ] **Split `schema.ts`** (L) [6]
  - Split `graphql/src/schema.ts` by domain, with `validation.ts` and a central error map.
  - Add a `notFound()` helper.
- [ ] **GraphQL codegen** (M) [7]
  - For the web (types from the schema), replacing the hand-written types in `queries.ts`.
- [ ] **Split `queries.ts`** (M) [7]
  - By feature; use a real fragment for shelf entries and return the same fields from `ADD_TO_SHELF`.
- [ ] **One mutation pattern** (M) [7]
  - For the web (e.g. `useEdit` everywhere), and one cache-update approach.
- [ ] **Web dedupe** (S) [7]
  - Shelf labels, reader avatar, progress bar, year/pages line, the error-message helper.
- [ ] **Book page query** (S/M) [7]
  - Fetch the one entry, not the whole shelf (`BookPage.tsx`).
- [ ] **N+1 batching** (M) [2.8]
  - DataLoader-style batching for `Profile.shelf` and `Profile.goal`.
- [ ] **Pagination** (M) [6]
  - For `listShelf`; stream or cap the CSV export.
- [ ] **PIN lockout** (S) [6]
  - Make it escalate (longer locks after repeated lockouts).
- [ ] **Join-request limits** (S) [6]
  - A cooldown after a denial, and a per-requester limit, so a few accounts can't fill a family's 5 slots.
- [ ] **Email lookup** (S) [6] **(verify)**
  - Restrict it to parents' emails, or accept "any member" deliberately; decide whether `accounts.email` should be unique.
- [ ] **`deleteProfile` race** (S) [6] **(verify)**
  - Check whether DSQL enforces `references`; if not, fix the race with `addToShelf`/`setGoal`.
- [ ] **Core helper dedupe** (S) [6]
  - `isRecord`/`num`, `clean`/`withoutUndefined`, the ISBN regex.
- [ ] **Unused code** (S) [6]
  - Remove `pg-connection-string` from `core` and exports nobody uses.
- [ ] **Structured logging** (M) [6]
  - Request id, operation name and JSON format; metrics for search failures and retries.
- [ ] **Token refresh race** (S) [7]
  - Share one in-flight silent renew in `getAccessToken` (`web/src/auth.ts`).
- [x] **Goal year** (S) [7]
  - Take it from the family's zone in Settings, as on the profile page.
- [ ] **Small web fixes** (S) [7]
  - Remove dead `cover-sm`; the redundant check in `ProfilesSection.tsx`; `Separator` inside `ul`; the non-null assertion in `Shelves.tsx:43`.
- [ ] **Retire Alexa/Echo leftovers** (M) [9]
  - Drop `ALEXA`/`WIDGET` from `ProgressSource`.
  - Remove the `alexa_devices` update in `deleteProfile`.
  - A migration to drop `alexa_devices` and `profiles.alexa_person_id`.
  - Clean the comments and `core/package.json`.
  - Do this as its own PR.

## P3 — docs and housekeeping

- [x] **`CLAUDE.md`** (S) [9]
  - Rewrite the intro ("Early stage…"), the lint note and the architecture section (no Alexa/Echo clients). Done in PR #44.
- [x] **`CONTEXT.md`** (S) [9]
  - Retired: deleted, since `HANDOFF.md` replaced it.
- [x] **Root README** (M) [9]
  - What the app is, setup, the hand-made `gnl-books/app` secret, bootstrap, deploy, tests (including local Postgres).
  - Replace the boilerplate `infra/README.md`. Both done in PR #44.
- [x] **`TODO.md` and `PLAN.md`** (S) [9]
  - Prune stale lines ("Admin-created users only", Alexa open questions, "React Router v7").
  - `TODO.md` is now kept out of git (it named a personal email, and the other personal repos keep theirs local).
- [ ] **Dependency versions** (S) [9]
  - Align duplicates across workspaces (`vite`, `@vitejs/plugin-react`, `tsx`).
  - Add `packageManager` and `engines`.
- [ ] **Staging environment** (L) [8]
  - Decide whether to add one, once the infra config module exists.
