# Session Expiry and Network Errors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dead session shows the sign-in card with "Your session expired. Sign in again."; a network failure never signs anyone out and offers **Try again**; every error alert speaks plainly.

**Architecture:** A pure `describeError` turns any error into words. `auth.ts` owns an "expired" flag and `sessionExpired()`, and its `getAccessToken` throws a `NetworkError` instead of silently sending no token. An Apollo `ErrorLink` calls an injected `onUnauthenticated` on any 401. `AuthGate` reads the flag. A shared `ErrorAlert` replaces the hand-written alerts.

**Tech Stack:** React 19, Apollo Client 4 (`ErrorLink`, `CombinedGraphQLErrors`, `ServerError`), oidc-client-ts 3 (`ErrorResponse`) with react-oidc-context, Radix Themes, Vitest 5 + Testing Library (happy-dom).

**Spec:** `docs/superpowers/specs/2026-12-13-session-expiry-design.md`

## Global Constraints

- Web only (`packages/web`). No API or schema change.
- Copy, exact: `Your session expired. Sign in again.` · `Couldn’t reach the server. Check your connection and try again.` · `Something went wrong on our side. Try again in a moment.` · button `Try again`. Use the typographic apostrophe `’`, as the rest of the app does.
- No Radix component that injects a style tag (CSP); `Callout` and `Button` are fine.
- Edits with the Edit/Write tools only; minimal comments; reasoning goes in commit bodies.
- Run tests from the repo root: `yarn test --project web` (and `yarn typecheck` before each commit). Mutation-check every new behavior: break it, see a test fail, restore it.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **Several queries hit 401 at once** (a page with two queries): `sessionExpired()` runs more than once; it must stay harmless and the card shows once. Test in Task 2.
- **Cognito answers 5xx or times out during refresh**: that is "couldn't reach", never "expired"; the stored session must survive. Test in Task 2.
- **The 401 arrives in either shape**: `CombinedGraphQLErrors` with code `UNAUTHENTICATED` (Apollo Server's `application/graphql-response+json`) or `ServerError` with `statusCode` 401 (plain JSON). Both trigger expiry. Test in Task 3.
- **Try again while still offline**: the alert comes back, not a spinner that never ends. Test in Task 5.
- **The expiry card next to a stale renew error**: `auth.error` from the failed renew must not show "Sign-in failed: …" under the expiry wording. Test in Task 4.

---

### Task 1: `describeError` and `NetworkError`

**Files:**
- Create: `packages/web/src/errors.ts`
- Test: `packages/web/test/errors.test.ts`

**Interfaces:**
- Produces: `class NetworkError extends Error` (constructor `(message: string, options?: { cause?: unknown })`); `describeError(error: unknown): string`; the three copy constants exported as `SESSION_EXPIRED`, `UNREACHABLE`, `SERVER_FAULT`.

Rules for `describeError`, in order:
1. `CombinedGraphQLErrors.is(error)`: look at `error.errors[0].extensions?.code`. `UNAUTHENTICATED` → `SESSION_EXPIRED`. Missing, `INTERNAL_SERVER_ERROR`, `GRAPHQL_PARSE_FAILED`, `GRAPHQL_VALIDATION_FAILED` or `BAD_REQUEST` → `SERVER_FAULT`. Any other code (the API's deliberate ones: `NOT_FOUND`, `BAD_USER_INPUT`, `PIN_*`, `BOOK_SOURCE_*`, …) → that error's `message`.
2. `ServerError.is(error)`: `statusCode` 401 → `SESSION_EXPIRED`; otherwise `SERVER_FAULT`.
3. `NetworkError`, a `TypeError` (what `fetch` throws offline), or an error whose `name` is `'ErrorTimeout'` → `UNREACHABLE`.
4. Any other `Error` → its `message` (local errors such as "The API sent no file" stay as written). Anything else → `String(error)`.

- [ ] **Step 1: Write the failing tests** — one per rule: `NOT_FOUND` "Profile not found" → `'Profile not found'`; `UNAUTHENTICATED` → `SESSION_EXPIRED`; `INTERNAL_SERVER_ERROR` and a code-less GraphQL error → `SERVER_FAULT`; `new ServerError(...)` 401 → `SESSION_EXPIRED`, 502 → `SERVER_FAULT`; `new TypeError('Failed to fetch')`, `new NetworkError('x')` and an `Error` with `name = 'ErrorTimeout'` → `UNREACHABLE`; `new Error('The API sent no file')` → that text; `'boom'` → `'boom'`. Build GraphQL errors with `new CombinedGraphQLErrors({ errors: [{ message, extensions: { code } }] })`.
- [ ] **Step 2: Run** `yarn test --project web packages/web/test/errors.test.ts` — expect FAIL (module not found).
- [ ] **Step 3: Implement** `errors.ts`.
- [ ] **Step 4: Run** the same command — expect PASS. Mutation-check rule 1's code list and rule 3.
- [ ] **Step 5: Commit** `Add describeError, which turns any API or network error into plain words`.

### Task 2: The expiry flag and `getAccessToken` (`auth.ts`)

**Files:**
- Modify: `packages/web/src/auth.ts`
- Test: `packages/web/test/auth.test.ts` (new; `auth.live.test.ts` stays as is)

**Interfaces:**
- Consumes: `NetworkError` (Task 1); `ErrorResponse` from `oidc-client-ts`.
- Produces: `sessionExpired(): Promise<void>` (sets the flag, notifies subscribers, `await userManager.removeUser()`; idempotent); `isSessionExpired(): boolean`; `subscribeSessionExpired(listener: () => void): () => void` (for `useSyncExternalStore`); `handleSilentRenewError(error: Error): void`, registered at module scope with `userManager.events.addSilentRenewError`. `getAccessToken()` keeps its signature.

`getAccessToken`: when the stored user is expired, call `signinSilent()`. If it throws an `ErrorResponse`, `await sessionExpired()` and return `undefined`. If it throws anything else, throw `new NetworkError('Couldn’t reach sign-in', { cause })`, so the session survives. `handleSilentRenewError` calls `sessionExpired()` only for an `ErrorResponse`.

- [ ] **Step 1: Write the failing tests** with `vi.spyOn(userManager, 'getUser' | 'signinSilent' | 'removeUser')` and `vi.resetModules()` + dynamic import per test so the flag starts clear:
  - `signs out and reports expiry when Cognito rejects the refresh token` — `signinSilent` rejects `new ErrorResponse({ error: 'invalid_grant' })` → resolves `undefined`, `removeUser` called, `isSessionExpired()` true.
  - `keeps the session when Cognito cannot be reached` — rejects `new TypeError('Failed to fetch')` → rejects with `NetworkError`, `removeUser` not called, flag false. Same for `new Error('Bad Gateway (502)')`.
  - `returns the token without renewing while it is valid` — unchanged behavior.
  - `tells subscribers once, however many times expiry is reported` — two concurrent `sessionExpired()` calls → listener called once, no rejection.
  - `a failed background renew signs out only when the token was rejected` — `handleSilentRenewError(new ErrorResponse(...))` sets the flag; `handleSilentRenewError(new Error('timeout'))` does not.
- [ ] **Step 2: Run** `yarn test --project web packages/web/test/auth.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** in `auth.ts`.
- [ ] **Step 4: Run** — expect PASS; mutation-check the `ErrorResponse` check and the once-only notify.
- [ ] **Step 5: Commit** `Tell an expired session from an unreachable Cognito when refreshing`.

### Task 3: The Apollo error link

**Files:**
- Modify: `packages/web/src/apollo.ts`, `packages/web/src/main.tsx`, `packages/web/test/fakeApi.ts`
- Test: `packages/web/test/apollo.test.ts`

**Interfaces:**
- Consumes: `sessionExpired` (Task 2).
- Produces: `ClientOptions.onUnauthenticated?: () => void`. `main.tsx` passes `onUnauthenticated: () => void sessionExpired()`.

The link goes first in `ApolloLink.from([errorLink, authorization, http])`. It calls `onUnauthenticated` when `ServerError.is(error) && error.statusCode === 401`, or `CombinedGraphQLErrors.is(error)` and any error's `extensions.code === 'UNAUTHENTICATED'`. It never retries or swallows: the error still reaches the page.

`fakeApi` change: a handler (or list item) that is a `Response` is returned as is, so a test can send a 401 with its own content type. Note it in the doc comment.

- [ ] **Step 1: Write the failing tests:** `reports a 401 GraphQL reply as an expired session` (Response status 401, `application/graphql-response+json`, body `{ errors: [{ message: 'Invalid or expired token', extensions: { code: 'UNAUTHENTICATED' } }] }`) → spy called once and the query rejects; `reports a plain 401 as an expired session` (status 401, `text/plain`) → spy called; `does not treat FORBIDDEN or a network failure as expiry` (a 200 with code `FORBIDDEN`; a fetch that throws `TypeError`) → spy not called.
- [ ] **Step 2: Run** `yarn test --project web packages/web/test/apollo.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** the link, the option, the `fakeApi` branch and the `main.tsx` wiring.
- [ ] **Step 4: Run** — PASS; mutation-check each of the two 401 conditions.
- [ ] **Step 5: Commit** `Treat any 401 from the API as an expired session`.

### Task 4: `AuthGate` expiry wording

**Files:**
- Modify: `packages/web/src/AuthGate.tsx`
- Test: `packages/web/test/AuthGate.test.tsx`

**Interfaces:**
- Consumes: `isSessionExpired`, `subscribeSessionExpired` (Task 2), via `useSyncExternalStore`.

When expired and not authenticated: the heading reads `Your session expired. Sign in again.` in place of "Welcome back", the sign-up hint is hidden, and `auth.error` is not shown. The Sign in button and its return-to-page state are unchanged.

- [ ] **Step 1: Write the failing tests** (mock `../src/auth.ts` with `vi.hoisted` state, like `useAuth`): `asks to sign in again after the session expired` → heading text, Sign in button present; `keeps the stale renew error out of the expiry card` → `auth.error = new Error('invalid_grant')`, no `alert` role; the existing "Welcome back" tests still pass when not expired.
- [ ] **Step 2: Run** `yarn test --project web packages/web/test/AuthGate.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; mutation-check the heading switch and the hidden error.
- [ ] **Step 5: Commit** `Say the session expired on the sign-in card`.

### Task 5: `ErrorAlert` with Try again, and plain words everywhere

**Files:**
- Modify: `packages/web/src/ui.tsx`; query sites `Home.tsx:14`, `ProfilePage.tsx:22`, `BookPage.tsx:182`, `ProfilesSection.tsx:172`, `GoalsSection.tsx:98`, `JoinRequestsSection.tsx:35`, `TimezoneSection.tsx:71`, `ExportSection.tsx:41`; string sites `useEdit.ts:20`, `ExportSection.tsx:32`, `ManualAddPage.tsx:76`, `SearchPage.tsx:93,218`, and `error?.message` in `CreateFamily.tsx:106`, `JoinFamily.tsx:111`; drop the `Something went wrong: ` prefix wherever such a string is shown (`BookPage.tsx:242`, `GoalsSection.tsx:117`, `JoinRequestsSection.tsx:76`, `ProfilesSection.tsx:192`, `RemoveFromShelf.tsx:70`, `SearchPage.tsx:167,262`, `TimezoneSection.tsx:60`).
- Test: `packages/web/test/ui.test.tsx`, one page test in `packages/web/test/ProfilePage.test.tsx`, and the wording updates listed in Step 4.

**Interfaces:**
- Consumes: `describeError` (Task 1).
- Produces: `ErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => void })` in `ui.tsx`: the `Alert` box with `describeError(error)` and, when `onRetry` is given, a `Try again` button (`variant="soft"`, `size="1"`). Query sites pass `onRetry={() => void refetch().catch(() => undefined)}` (for `Home`, refetch whichever query failed). Leave `PinForm`, `CreateFamily`'s local validation, `SearchPage.tsx:255` (already has its own Try again) and `AuthGate` as they are.

- [ ] **Step 1: Write the failing tests:** in `ui.test.tsx`, `ErrorAlert shows plain words and retries` (a `TypeError` → `UNREACHABLE` text; clicking Try again calls `onRetry`; no button without `onRetry`). In `ProfilePage.test.tsx`, `offers to try again when the page could not load` — the profile query fails with a network error, then succeeds on the second request: alert with `UNREACHABLE` → click Try again → the profile shows; and `shows the alert again when a retry fails too` — fails twice → the alert comes back after the click (Review Focus).
- [ ] **Step 2: Run** `yarn test --project web packages/web/test/ui.test.tsx packages/web/test/ProfilePage.test.tsx` — FAIL. (A failing fetch in `fakeApi`: a handler function that throws `new TypeError('Failed to fetch')`.)
- [ ] **Step 3: Implement** `ErrorAlert` and swap every site listed above.
- [ ] **Step 4: Update the wording tests** that pinned the old prefix: `ExportSection.test.tsx:131,170`, `GoalsSection.test.tsx:219`, `RemoveFromShelf.test.tsx:226`, `TimezoneSection.test.tsx:115`, `parentSession.test.tsx:186` now expect the bare message. Then run `yarn typecheck && yarn test` — all green.
- [ ] **Step 5:** Mutation-check `onRetry` wiring on one page and the `describeError` call in `useEdit`.
- [ ] **Step 6: Commit** `Show plain error messages with a Try again button`.

### Task 6: Docs

**Files:** `REVIEW_TODO.md` (tick the item, one line on what was done, like the search item), `packages/web/CLAUDE.md` (Architecture: one bullet on `describeError`/`ErrorAlert` and the expiry flow; Tests: the `Response` handler in `fakeApi`).

- [ ] **Step 1:** Edit both files.
- [ ] **Step 2: Commit** `Record the session-expiry work in the docs`.
