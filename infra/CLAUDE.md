# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Workspace guide for `infra/` (the CDK app). Repo-wide rules are in the root `CLAUDE.md`; read that first.

## Commands

Run from the repo root unless noted. AWS needs credentials: `zsh -ic 'assume agiannell >/dev/null 2>&1; <command>'` (each Bash call is a fresh shell).

```bash
yarn test --project infra          # the stack's Template assertions and the migration handler test; no AWS needed
yarn build:web                     # REQUIRED before synth/diff/deploy: the stack publishes packages/web/dist
cd infra && yarn cdk synth         # needs CDK_DEFAULT_ACCOUNT (set by the credentials); does a real Route 53 lookup
cd infra && yarn cdk diff          # read this before any deploy, especially for a DSQL cluster replacement
cd infra && yarn cdk deploy --require-approval never   # normally run by the deploy job in .github/workflows/ci.yml, not by hand
```

Deploys run from GitHub Actions on every push to `main`, after the checks pass for that commit (`ci.yml`'s `deploy` job, `production` environment, OIDC), so merging a PR deploys it. Ask the user before deploying locally or re-running the workflow. `cdk.json` runs `npx tsc` before every synth, so synth is slow and fails on any type error.

## Layout

- `lib/gnl-books-stack.ts` is the whole stack, in sections: Database, Migrations, Web, Auth, API. Nothing reads env or CDK context except `webDist` and the AWS account. The certificate ARN itself comes from SSM at deploy time. The sign-in page's look is in `lib/sign-in-branding.ts`, its logos in `sign-in/`.
- **Settings live in `lib/config.ts`:** region, domains, secret and role names, the local dev port, function sizes and timeouts, rate limits, how long sessions, logs, caches and backups last, alarm limits and the diff role. It holds plain values only (no CDK import, no env, no account ID), because `packages/web/vite.config.ts` and `apiTarget.ts` import it too. Names used once, the access log's format and the alarms' search terms stay in the stack. A change to `REGION` or `ZONE_NAME` must also be made in `.github/workflows`, and a change to `ZONE_NAME` in `diff/live-template.mts` (that job checks out `diff/` alone).
- `lambda/migrate.ts` is the migration runner. The stack bundles `db/migrations/*.sql` next to it (an esbuild `afterBundling` hook copies them) and invokes it with a CDK `Trigger`.
- `bin/gnl-books.ts` takes the account from `CDK_DEFAULT_ACCOUNT` and the region from `lib/config.ts`. The repo is public: never put an account id in source. `cdk.context.json` is gitignored because its keys contain the account id.

## What spans several parts of the stack

- **Sign-up count:** `lambda/preSignUp.ts` is the user pool's pre sign-up trigger and counts new sign-ups by the hour (`takeSignUpPlace` in core). It throws both for a full hour and for a failure, so its alarms count log lines (`lambda/preSignUpLogLines.ts`, `SIGN_UP_FAILURE_LINE_TERMS`), not Lambda errors. A deploy updates the pool before it runs the migrations, so a change the function needs in the database ships in an earlier deploy than the code that uses it. It connects as `gnl_books_sign_up` (`provisionSignUpRole`: granted that one table, no default privileges), wired like the API's role below. Its 4-second timeout and the limits inside it stay under Cognito's 5 seconds.
- **Database roles, wired together.** The migration runner connects as DSQL `admin` (`grantConnectAdmin`) and runs the migrations, then calls `provisionAppRole` (in `packages/core`). That creates `gnl_books_app` and maps the API Lambda's IAM role to it. The API gets only `grantConnect` plus `DSQL_USER`. The runner learns the API role's ARN through `addEnvironment('DSQL_APP_ROLE_ARN', ...)`, and the trigger `executeAfter(graphqlFunction)` so the role exists first. Tests pin all of this: only the runner may hold `dsql:DbConnectAdmin`. The API function updates before the trigger maps its role, so API calls can fail for a few seconds during a deploy that changes the role.
- **The trigger reruns when the runner's code or config changes** (`executeOnHandlerChange`), which includes a new migration file, since the SQL is bundled into the function. If the runner throws, the deploy fails.
- **The SPA and the API share one CloudFront distribution** (API at `/graphql`), so there is no CORS. The site behavior carries a response headers policy with the CSP; its limits (no inline `<style>`, covers only from `https://assets.hardcover.app`) constrain the web UI, see `packages/web/CLAUDE.md`.
- **Logs:** the stack makes `/gnl-books/api`, `/gnl-books/requests` (the HTTP API's access log, with no caller address, header or body), `/gnl-books/migrations`, `/gnl-books/pre-sign-up` and `/gnl-books/site-deployment`, all kept `LOG_RETENTION_DAYS` and deleted with the stack. Pass `logGroup` to any new function: without it the `useCdkManagedLogGroup` flag makes a `/aws/lambda/...` group kept two years. The trigger's and bucket cleanup's helper functions take none.
- **Alerts:** one SNS topic, the CloudWatch alarms on it (limits are in `lib/config.ts`) and an EventBridge rule for failed backup jobs. No subscription is in the stack; `HANDOFF.md` has the owner's command. The API error alarm counts log lines, so a change to how errors are logged must still match `API_ERROR_LINE_TERMS`.
- **Three `BucketDeployment`s:** hashed `assets/*` (immutable, 1 year, `prune: false` so open tabs keep working), `config.json` with the web app's sign-in settings (`no-cache`, `prune: false`, invalidates its own path) and everything else (`no-cache`, invalidates, prunes but excludes the other two). The index deployment depends on both others.
- **Cognito:** self sign-up is on (email verified first). The pool is `RETAIN` with deletion protection. The web client is public (PKCE). The API role may call `cognito-idp:AdminGetUser` on this pool only. The web app gets the region, pool id, client id and sign-in address from `/config.json`; the key names must match `SignInSettings` in `packages/web/src/config.ts`, and a stack test checks them with the app's own reader. The stored session is filed under the pool and client ids, so replacing either signs everyone out.
- **Two sign-in pages:** the app uses the managed login page at `SIGN_IN_DOMAIN`, which `config.json` carries (the `HostedUiUrl` output is the old address). The classic page on the `AUTH_DOMAIN_PREFIX` domain is kept, and allowed by the CSP, for pages opened before the switch and as the way back; to go back, make the `signInUrl` line under `SignInSettingsDeployment` in `lib/gnl-books-stack.ts` ``signInUrl: `https://${AUTH_DOMAIN_PREFIX}.auth.${this.region}.amazoncognito.com`,``, and in the test "publishes every value the web app reads" (`test/gnl-books.test.ts`) make the expected line `signInUrl: 'https://gnl-books.auth.us-west-2.amazoncognito.com',`.
- **Secrets:** `gnl-books/cdk` is stack-owned (generated `parentTokenKey`). `gnl-books/app` is hand-made (holds `hardcoverApiKey`); the stack imports it by name and never creates or changes it, and the API cannot work until it exists. `OriginHeaderSecret` is stack-owned: CloudFront sends it to the API, which refuses requests without it. CloudFormation reads it into the distribution only when the distribution changes, so follow `HANDOFF.md` to change it.
- **Stateful resources are protected:** the DSQL cluster and the user pool are `RETAIN` with deletion protection, and the backup vault is `RETAIN`. The site bucket is `DESTROY` on purpose.
- **Shared resources come from the `aws-foundation` repo** (a sibling repo, one stack in this account): the us-east-1 CloudFront certificate for `*.gnlfamily.com`, read from SSM `/foundation/certificate/gnlfamily-wildcard` at deploy time, and the account's monthly budget alert. The foundation must be deployed before this stack; a missing parameter fails the deploy. Tests and CI synth need no AWS, since the parameter is only resolved by CloudFormation.
- `aws-cdk` (the CLI) is pinned exactly while `aws-cdk-lib` and `@aws-cdk/aws-dsql-alpha` use `^`; keep them compatible by hand.

## Tests

`test/gnl-books.test.ts` builds the stack once with the feature flags from `cdk.json`, context `aws:cdk:bundling-stacks: []` (no esbuild) and `webDist` pointing at `infra/placeholder` (no web build), under a fake account (`111111111111`) so the hosted-zone lookup returns a dummy. Add an assertion whenever you change IAM, the CSP, caching, or what the trigger depends on. `test/setup.ts` cleans CDK's temp directories (skip with `CDK_NO_CLEAN_TESTS`). `migrate-handler.test.ts` mocks `@gnl-books/core`.
