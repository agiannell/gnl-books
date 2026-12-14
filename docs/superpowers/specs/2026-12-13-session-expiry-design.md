# Session expiry and network errors (design)

P0 from `REVIEW_TODO.md` ("Session expiry and network errors", review §2.2). Web only (`packages/web`); no API change.

## Why

The family tablet stays signed in for up to a year, and kids use it. When the session dies or the network drops, pages show raw text such as "Something went wrong: Missing bearer token", with no way forward but a reload. A reader should either be asked to sign in again or be offered a retry, in plain words.

## How it works today

- `getAccessToken` (`auth.ts`) refreshes an expired token with `signinSilent()` and, if that fails for any reason, sends the request with no token. The API answers 401 `UNAUTHENTICATED`.
- `react-oidc-context` decides `isAuthenticated` only when a user is loaded, so `AuthGate` keeps showing pages after the session is dead. A failed background renew is recorded in `auth.error` and never shown.
- About ten places render `<Alert>Something went wrong: {error.message}</Alert>`, none with a retry.

## Goals

- A dead session swaps the page for the sign-in card, saying "Your session expired. Sign in again." Signing in returns to the same page (`AuthGate` already does this).
- A network failure never signs anyone out. It shows "Couldn't reach the server. Check your connection and try again." with a **Try again** button.
- Every query error alert uses one shared component with a friendly message and a retry.

## Non-goals

- A banner that keeps the page on expiry (option B, declined). Unsaved typing is lost on expiry.
- Sharing one in-flight renew between overlapping requests (review §7), and the route `errorElement` (its own P0).
- Changing the API's error codes.

## Approaches

1. **One central check (chosen).** `getAccessToken` tells a rejected refresh token from an unreachable Cognito; an Apollo error link catches every 401/`UNAUTHENTICATED` reply; both call one `sessionExpired()`; `AuthGate` shows the card. Covers tokens revoked on the server, in one place.
2. `AuthGate` watches only the renew error. Misses 401s while the local token still looks valid.
3. Each page checks its own error. The same logic in ten files, bound to drift.

## Design

- **Telling the failures apart** (`auth.ts`): `signinSilent()` throws oidc-client-ts's `ErrorResponse` when Cognito answers with an OAuth error (for example `invalid_grant`: refresh token revoked or past its lifetime). That means the session is over. Anything else (a fetch `TypeError`, `ErrorTimeout`, a 5xx) is "couldn't reach": `getAccessToken` throws, so Apollo reports a network error instead of the API answering 401.
- **The expiry signal**: a small module (for example `session.ts`) holding an `expired` flag with subscribe/get, and `sessionExpired()`, which sets the flag and calls `userManager.removeUser()` (the refresh token is dead, so nothing is lost). Calling it twice is harmless. It also fires from `userManager.events.addSilentRenewError` when that error is an `ErrorResponse`.
- **Apollo** (`apollo.ts`): an `ErrorLink` that calls an injected `onUnauthenticated` when a reply is HTTP 401 (`ServerError` with `statusCode` 401) or carries a GraphQL error with code `UNAUTHENTICATED`. Injected like `getAccessToken`, so tests can pass a spy.
- **`AuthGate`**: when the flag is set, the card's text reads "Your session expired. Sign in again." in place of "Welcome back". It shows whenever the user is not authenticated, so the redirect needs no new code.
- **`ErrorAlert`** (`ui.tsx`): `{ error, onRetry? }`. It maps the error to words: network → the "couldn't reach" line; a GraphQL error with a code the API sets on purpose → the API's own message (they are written for people, e.g. "Incorrect PIN"); an internal server error → "Something went wrong on our side." It shows **Try again** when `onRetry` is given. Query pages pass `refetch`; mutation errors (`useEdit`) get the friendly words without a retry, since the reader can press the button again.

## Left to the builder

Exact copy beyond the lines above, the file split, and which call sites can pass `refetch`.

## Tests

- `getAccessToken`: `ErrorResponse` → expired and no token; network error → throws, not expired.
- The error link: a 401 and an `UNAUTHENTICATED` error call `onUnauthenticated`; a `FORBIDDEN` or a network error does not.
- `AuthGate` shows the expiry wording after `sessionExpired()`.
- `ErrorAlert`: each mapping, and Try again calls `onRetry`. One page test end to end (a failing query, then Try again loads it).
- Mutation-check each.
