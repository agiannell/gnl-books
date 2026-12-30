# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Workspace guide for `packages/web` (`@gnl-books/web`): the single-page app. React 19, Vite 8, react-router 8, Apollo Client 4, Radix Themes, `react-oidc-context` for Cognito sign-in. Repo-wide rules are in the root `CLAUDE.md`.

## Commands

```bash
yarn workspace @gnl-books/web dev        # Vite on :5173 (strictPort: Cognito lists this exact callback URL)
yarn workspace @gnl-books/web build      # tsc -b && vite build; from the root, `yarn build:web`
yarn lint                                # oxlint, from the repo root; the pre-commit hook lints and formats staged files
yarn workspace @gnl-books/web typecheck  # fails if queries.generated.ts is out of date, then tsc -b
yarn test --project web                  # from the repo root (happy-dom + Testing Library); -t "name" or a path for one
```

**To see a change on screen, use the demo:** `yarn demo` at the repo root serves this app's source at <http://localhost:4321> with a made-up family and no AWS or account. The parent PIN is `1234`. `?as=newcomer` signs in as someone with no family (they can create one, or ask to join by `robin@demo.example`); `?as=parent` switches back. It cannot prove DSQL's write conflicts or other differences from Postgres, the database role, Cognito, Hardcover, or the content security policy. The demo replaces `auth.ts` and `config.ts` with `packages/demo/src/web/demoAuth.ts` and `demoConfig.ts`, so a new export the app uses from either needs one there too (a test in `packages/demo` fails until it has).

**`dev` needs a real sign-in and an API.** It proxies `/graphql` to the address in `GNL_BOOKS_API`, or to `http://localhost:4000` (`yarn workspace @gnl-books/graphql dev`), and prints which one (`apiTarget.ts`). `GNL_BOOKS_API=https://books.gnlfamily.com` uses the live site, and so reads and writes real data; so does a local API whose `DSQL_ENDPOINT` is the live cluster. Sign-in is always the real Cognito sign-in page, set up from `public/config.json` (gitignored; `README.md`, "Configuration", says how to get it). In production the same path is served by CloudFront on the site's own origin, so there is no CORS and the client uses a relative `/graphql`.

**Supported browsers:** `vite.config.ts` sets no `build.target`, so the build uses Vite's default (Safari 16.4+, Chrome 111+, Firefox 114+). A browser API older than that, such as `Intl.supportedValuesOf` (Safari 15.4), needs no guard; a newer one does. Supporting older browsers means setting `build.target` first.

## UI constraints from the content security policy

The CSP (set in `infra/lib/gnl-books-stack.ts`) allows no inline `<style>` elements and no inline scripts, and a static site cannot use nonces. So:

- The UI is **Radix Themes** plus plain CSS files (`src/index.css` for what the theme lacks). Do not add a CSS-in-JS library (Emotion, styled-components, MUI, Chakra, Mantine), and avoid Radix components that inject a style tag or lock scroll (Dialog, Select, Popover, DropdownMenu). Native `<select className="native">` is used instead.
- Inline `style="…"` **attributes** are allowed (`style-src-attr`). Fonts and images must come from `'self'`; book covers only from `https://assets.hardcover.app` (`Cover.tsx` renders https only, no-referrer).
- If a change needs one of these, loosen the policy in the stack on purpose rather than working around it.
- A PIN is typed only into `PinBox`, whose own font (`src/pin-dots.ttf`) draws every character as a dot, so the box never draws a digit. Vite would inline so small a file as a `data:` URL, which `font-src` blocks, hence `?no-inline`.

## Architecture

- `main.tsx` → `routes.tsx` (route definitions only; tests rebuild the tree with `createMemoryRouter(routes[0].children)`) → `App.tsx` (the header and `AuthGate`, so every page including 404 is behind sign-in). `AppHeader.tsx` (the reader, the gear, sign-out) sits outside the gate: it asks the API nothing when signed out, and never waits for what it asks.
- **Every page's `h1` is `PageHeading`**: it sets the tab's title, and takes focus after a link or Back (`pageArrival.ts`). `ScrollRestoration` in `App` owns where a page opens.
- **A page that throws while rendering** shows `RouteError` ("Something went wrong", Go home, Reload). The pages sit in a pathless route whose `errorElement` keeps the header; the root route's `errorElement` covers `App` itself failing.
- **Auth and config:** `auth.ts` configures `react-oidc-context` (code + PKCE, long refresh token). The Cognito region, pool id, client id and sign-in address come from `/config.json`, which the deploy writes. `main.tsx` loads it before the first render, and shows `SettingsProblem` if it can't. Until then `signInSettings()` throws, so nothing may read the settings or call `userManager()` at import time. Tests call `setSignInSettings` themselves, again after each `vi.resetModules()`.
- **`apollo.ts`** builds the client from injected pieces (`getAccessToken`, `getParentToken`, `onUnauthenticated`, `fetch`), which is what lets tests pass a fake fetch. The bearer token goes on every request; `X-Parent-Token` only when a parent session is unlocked.
- **Expired sessions and errors:** only Cognito refusing the refresh token (`ErrorResponse`) calls `sessionExpired()` (`auth.ts`), which forgets the user; `AuthGate` then says "Your session expired". A 401 from the API is not proof by itself (the token can expire in transit, or the API can fail to check it), so `handleUnauthenticated` renews once and applies the same rule. It and `getAccessToken` share one renewal in flight (`renewOnce`); the library's own `automaticSilentRenew` does not go through it. Any other refresh failure throws `NetworkError` and keeps the session, so a dropped connection never signs a child's computer out. Show errors through `describeError` (`errors.ts`): the API's messages pass through when they carry a code it sets on purpose, faults and code-less errors get a generic line, network failures say the server could not be reached. Query pages use `ErrorAlert` with `onRetry={refetch}`.
- **GraphQL documents** are in `.graphql` files under `src/`, one per feature: `bookPage`, `shelves` (and the reader page), `search` (and adding), `settings`, `goals`, `joining` (a family) and `parentPin`; a fragment that several use has its own file (`entryFields.graphql`). GraphQL Code Generator (`codegen.yml`) turns them and `../graphql/schema.graphql` into `src/queries.generated.ts`: the typed documents and the types of their answers and variables. The file is committed and never edited by hand. After changing a document or the schema, run `yarn update:types` at the repo root; `yarn typecheck` fails while it is out of date (tests and the build do not check). The app imports the generated `…Document` constants, and a narrower type built from the generated ones lives in the module that owns it. Let `useQuery`, `query` and `mutate` infer their types from the document; do not name them. **Every query that reads `family` must ask for `id`**, so Apollo stores the family as one object and merges what each query reads; without it a query that skips a field replaces the whole object. `test/queries.test.ts` guards this, and finds the family queries itself.
- **Parent unlock** is held in memory only (`parentSession.ts`). `ParentSessionProvider` renews it on activity (at most every 30 s), and locks on expiry, a hidden tab, or the Lock button. `ParentGate` (Settings) shows `PinForm` until unlocked, and it is the only PIN box: a locked book page's "Remove from shelf" links to Settings instead, so children's most-used page invites no guesses toward the family lockout. The server enforces all of this; the client only hides things.
- **A user with no family** sees `NoFamily` (`Home.tsx`): create a family, or ask to join one by the email an adult in it signs in with (`JoinFamily`). While a request is open they see `RequestSent`, which polls for the answer (only while it is on screen and the tab is visible); if a parent declined, the "Request declined" notice. One query, `JoinRequestStatus`, answers all three. A parent approves in Settings → Join requests.
- **Mutations** have one way to be saved: the `useEdit` hook (`useEdit.ts`). Its `edit` sends one mutation and its `run` a change of several steps; it sends one at a time, reloads after a conflict and puts the failure in words. Not yet on it: `JoinFamily` (`useMutation`). `ParentSessionProvider`'s unlock and renewal call `client.mutate` themselves, as they save nothing. The book page sends its saves one at a time (`turns.ts`): its rating, review and page use `useSave`, which disables nothing, and the changes that move the book or change its reads share one `useEdit`. A new control there that saves takes the page's `inTurn` (the finished-book card, which other pages open too, gets the same queue from `turnsFor` itself), and confirms with `Confirmation` (`ui.tsx`) on a line that takes no new room, so that nothing moves. Settings sections are `Panel`s that read with `cache-and-network` and update with `refetchQueries`.
- **A button that waits for a save is a `FocusKeepingButton`** (`ui.tsx`), never `disabled`, and its form's submit handler checks the busy flag too.
- **A limit the API also checks** (a length, a range, the PIN's pattern) comes from `@gnl-books/limits`, never a copied number. The web app imports nothing from `core`.
- **A start or finish date is asked for with `PartialDateField`**, never a bare date field: it takes a year, a month or a day. `partialDateEntry.ts` holds which form it opens on, what it sends and what it refuses.
- **`Home` shows its spinner only while it has no data yet.** Refetching `me` must not swap the page for a spinner, or the screen the user is on resets.

## Tests

- `test/fakeApi.ts` answers fetch by **operation name**: `{ Me: {data…}, Family: [first, second], Slow: () => promise }` (a list serves one reply per request and repeats the last). A `Response` is sent as is (for a 401 or another content type), and a handler that throws stands for a dropped connection. An operation with no handler throws `unexpected operation X`, which usually shows up as an unrelated alert.
- **A refusal fixture needs an error code** (`extensions: { code: 'BAD_USER_INPUT' }`, `NOT_FOUND`, `FORBIDDEN`), as the real API always sends one; without it `describeError` shows the generic server-fault line instead of the message.
- **Adding a query to a page the settings tests render means adding a default handler** to each `renderSettings` helper (`ProfilesSection`, `GoalsSection`, `ExportSection`, `TimezoneSection`, `parentSession` tests, and `JoinRequestsSection`), or dozens of unrelated tests fail.
- Fake replies must include every field the query asks for (and `__typename`/`id` for normalized types), or Apollo logs a missing-field error and returns no data. Do not add a field to the shared `Me` query without updating every fixture; prefer a separate root field, as `joinRequestDenied` does.
- Test behavior, not markup, and mutation-check new components: break the code, confirm a test fails, restore it. Two real bugs in this app were found by tests of the screen flow (the reset above, and native `type="email"` validation hiding the app's own message; `JoinFamily` uses `noValidate`).

## Known rough edges

Open work is in [GitHub issues](https://github.com/agiannell/gnl-books/issues).
