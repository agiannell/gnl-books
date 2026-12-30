# @gnl-books/web

The single-page app: React 19, Vite, react-router, Apollo Client, and [Radix Themes](https://www.radix-ui.com/themes). Sign-in is Cognito's managed login page (`books-auth.gnlfamily.com`) through `react-oidc-context` (authorization code with PKCE). In production it is served from S3 through the same CloudFront distribution as the API.

## Commands

```bash
yarn workspace @gnl-books/web dev        # http://localhost:5173
yarn workspace @gnl-books/web build      # type-check, then build to dist/
yarn lint                                # oxlint, from the repo root; the pre-commit hook lints and formats staged files
yarn workspace @gnl-books/web preview    # serve the built dist/
yarn test --project web                  # from the repo root
```

From the repo root, `yarn build:web` runs the build. The CDK stack publishes `dist/`, so it must exist before any `cdk synth`, `diff` or `deploy`.

To try a change, start with `yarn demo` at the repo root: it needs no account and touches no real data (see the [root README](../../README.md#trying-it-without-an-account-the-demo)).

The dev server signs in through the real Cognito and proxies `/graphql` to an API on this machine, `http://localhost:4000` (see [`packages/graphql`](../graphql#running-locally)). `GNL_BOOKS_API` names another one, and the dev server prints which it uses:

```bash
GNL_BOOKS_API=https://books.gnlfamily.com yarn workspace @gnl-books/web dev   # the live site: real data
```

A local API whose `DSQL_ENDPOINT` is the live cluster reads and writes real data too. The port is fixed at 5173 because the Cognito app client lists exactly that callback URL.

## Configuration

The app reads the Cognito region, user pool id, app client id and sign-in address from `/config.json` before it starts. The CDK stack writes that file into the site from its own resources, and `src/config.ts` checks it. There is no `.env` for the web app.

The dev server needs a copy in `public/`, which git ignores. Fetch the live site's, from the repo root:

```bash
curl -f -o packages/web/public/config.json https://books.gnlfamily.com/config.json
```

For another deployment, write the file by hand: `region`, `userPoolId` and `clientId` (the stack outputs `UserPoolId` and `WebClientId`), and `signInUrl` (`https://` and the stack's `SIGN_IN_DOMAIN`, with no trailing slash). The demo keeps its own sign-in and needs no file.

## Structure

| Area | Files |
|---|---|
| Entry and routing | `main.tsx`, `routes.tsx`, `App.tsx` (frame, `AuthGate`), `AppHeader.tsx` (reader, settings, sign-out) |
| Auth and API client | `auth.ts`, `AuthGate.tsx`, `apollo.ts`, `*.graphql` (the GraphQL documents, one file per feature), `queries.generated.ts` (the documents and their types, generated; `yarn update:types` at the repo root) |
| Reading | `Home.tsx`, `ProfilePage.tsx`, `BookPage.tsx`, `SearchPage.tsx`, `ManualAddPage.tsx`, `Shelves.tsx` |
| Parent area | `ParentGate.tsx`, `PinForm.tsx`, `ParentSessionProvider.tsx`, `SettingsPage.tsx` and its sections (readers, join requests, goals, time zone, export) |
| New users | `NoFamily.tsx`, `CreateFamily.tsx`, `JoinFamily.tsx` |

The parent unlock lives in memory only and re-locks on inactivity, a hidden tab, or the Lock button. The server enforces every parent-only action; the client only hides the controls.

## Styling constraint

The site's content security policy allows no inline `<style>` elements or scripts, and a static site cannot use nonces. So the UI uses Radix Themes plus plain CSS (`src/index.css`), and:

- do not add a CSS-in-JS library (Emotion, styled-components, MUI, Chakra, Mantine);
- avoid Radix components that inject a style tag or lock scroll (Dialog, Select, Popover, DropdownMenu); the app uses a native `<select>` instead;
- images come from the site's own origin, and book covers only from `https://assets.hardcover.app`.

Loosening the policy is a deliberate change to the CDK stack, not a workaround.

## Testing

Tests run in happy-dom with Testing Library, from the repo root. `test/fakeApi.ts` answers `fetch` by GraphQL operation name, so a test lists the replies its screen needs. Fake replies must include every field a query asks for, or Apollo returns no data. More on the fixtures and the cache rules (every query that reads `family` must ask for `id`) is in [`CLAUDE.md`](CLAUDE.md).
