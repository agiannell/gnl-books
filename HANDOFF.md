# HANDOFF

Written 2026-11-12 for whoever (or whichever Claude account) picks this project up next, and picked up on 2026-12-10 on a new machine and a new Claude account. A Claude account's memory does not carry over, so what it knew is written down here. Read this, then the root `CLAUDE.md`, then the `CLAUDE.md` in the workspace you are touching. `TODO.md` is the owner's local checklist (kept out of git, since the repo is public), `PLAN.md` is the original design, and `REVIEW_SUMMARY.md` is a dated review snapshot. Open work is in [GitHub issues](https://github.com/agiannell/gnl-books/issues).

## What this is, and where it stands

A private family reading tracker at **https://books.gnlfamily.com** (AWS `us-west-2`): a React SPA, a GraphQL Lambda, Aurora DSQL, Cognito. Adults sign in; kids are profiles. **How the family uses it:** children on a shared Mac, each in their own macOS account with a browser that stays signed in; parents on their own phones and at a child's Mac. There is no shared tablet, though `PLAN.md`, `REVIEW_SUMMARY.md` and older specs assume one. It is **deployed and working**. Every merge to `main` deploys (see "Deploy and verify"). What was built through PR #43:

- shelves, search (Hardcover), manual add, book page (rating, review, progress, finish), reading goals, CSV export in Goodreads' format, time zone, parent PIN gate, a Settings page (readers, join requests, goals, time zone, export);
- Radix Themes UI, favicon and apple-touch icon, search relevance ranking, remove-from-shelf;
- the API connecting as a **limited database role**, not `admin`;
- **open sign-up**: a new user makes a family or asks to join one by naming the email an adult in it signs in with; a parent approves or denies in Settings behind the PIN; a denied requester is told.

The user pool (on the Essentials plan) has two sign-in pages (#130). The app uses the branded managed login page at `books-auth.gnlfamily.com` (since #171). Cognito's classic page on its own prefix domain is kept for pages opened before the switch and as the way back; removing it is a later change, once nothing uses it. **To go back**, change two lines and merge them as a PR. In `infra/lib/gnl-books-stack.ts`, under `SignInSettingsDeployment`, make the `signInUrl` line ``signInUrl: `https://${AUTH_DOMAIN_PREFIX}.auth.${this.region}.amazoncognito.com`,``. In `infra/test/gnl-books.test.ts`, in the test "publishes every value the web app reads", make the expected line `signInUrl: 'https://gnl-books.auth.us-west-2.amazoncognito.com',`. Sessions should carry over, since the pool and client are the same.

Unfinished: a tried database restore (#104), searchable logs (#101); some reliability and accessibility bugs; CI and dependency tooling; features such as a demo mode, rereads and reader editing; and cleanup, including the Alexa leftovers. The [open issues](https://github.com/agiannell/gnl-books/issues) have the detail and priority. Security work is tracked privately.

**Not yet verified live:** approving a join request (tested only in automated tests), and the "Request declined" screen after a deny (the API and migration are deployed; the user planned to click through it).

**Repo state:** every push to `main` deploys, so once its CI run is green, `main` is what runs in production. A red or cancelled run means the previous commit is still live.

## Decisions already made (do not reopen without a reason)

- **Alexa skill, voice-linking in Settings, and the Echo Show widget are shelved** (2026-11-10): voice does not work for kids' voices or kids' devices. Designs stay in `PLAN.md`. Remnants in the database (`alexa_devices`, `alexa_person_id`, the `alexa` and `widget` sources) are due for removal (#135). Do not list Alexa work as next steps.
- **No Goodreads import acceptance test.** The CSV export is a pass-through of Goodreads' columns; if a future import fails, adjust then.
- **The shared `github-deploy` IAM role's trust policy stays as is** (it is shared with other projects; the owner chose not to tighten it).
- **Sign-up is open on purpose**, so the app can be shown to others. Joining a family needs a parent's approval behind the PIN. Safeguards: 20 new sign-ups an hour ("Sign-up cap"), `MAX_FAMILIES` = 100, 5 open requests per family, requests last 7 days, 5 asks per person in 24 hours, a 7-day wait after a denial, and asking never reveals whether an email belongs to a family.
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
- **An auto-mode permission classifier may refuse** applying migrations to the production cluster, creating a scratch DSQL cluster, and granting IAM changes. Do not work around it. The tested alternative for database work is a **throwaway local Postgres** (recipe in `packages/core/CLAUDE.md`): it reproduces the cluster's generated `schema.ts` exactly and runs the live tests that don't need the cluster, as CI does. Migrations reach production through the deploy's runner.
- **GitHub:** use the GitHub MCP tools for PRs, issues and reviews, not the `gh` CLI (the owner's preference; `gh` is not signed in on the current machine). `git push` works over SSH.
- **Yarn registry trap:** Yarn 1 in a workspaces repo ignores the project `.npmrc` and reads `~/.yarnrc`, which on the owner's machine points at a private Artifactory mirror. The project `.yarnrc` fixes root commands; a `yarn workspace <ws> add` still needs `--registry https://registry.npmjs.org`. CI fails the build if `yarn.lock` contains a non-public host. A workspace `add` can also leave `node_modules` without vitest; `yarn install --frozen-lockfile` restores it.
- **Node 24.22 locally** (it was 24.12, which is why the web tests use happy-dom: `jsdom` 31 needs 24.15+).

## State that lives outside the repo

- **Secrets Manager `gnl-books/app`** (hand-made, never touched by CDK): JSON with key `hardcoverApiKey`, the Hardcover token. Never put the token through chat or the repo. The API cannot work without this secret. **`gnl-books/cdk`** is stack-owned (`parentTokenKey`, the PIN-unlock signing key). A third is stack-owned with a generated name (`OriginHeaderSecret` in the stack): CloudFront adds it to API requests, and the API accepts only requests that come through the site ("Changing the origin header secret").
- **GitHub:** repo secrets `AWS_DEPLOY_ROLE_ARN` and `AWS_DIFF_ROLE_ARN` (both contain the account id), environment `production`, and two workflows: `ci.yml` (checks on push/PR, then deploys on push to `main`) and `infra-diff.yml` ("The diff on a PR").
- **Cognito user pool** `gnl-books` (RETAIN, deletion protection): two real adult users; the throwaway sign-up from join-request testing was deleted on 2026-12-11. The second adult was created by hand and has not signed in yet (`FORCE_CHANGE_PASSWORD`); temporary passwords expire, so it may need a resend (`admin-create-user --message-action RESEND`). A user created by hand (`admin-create-user`) with no `accounts` row would bootstrap its **own** family on first sign-in; link such a user with one `accounts` row (their `sub`, the family id) instead.
- **The web app's sign-in settings are written by the deploy** into `/config.json` on the site, from the stack's own pool and client, so nothing is copied by hand. A local copy for `dev` (`packages/web/README.md`, "Configuration") does not follow a later change.
- **An address record on `gnlfamily.com` itself**, which this stack does not make: Cognito requires it to create `books-auth.gnlfamily.com`.
- **`infra/cdk.context.json`** is gitignored (its keys contain the account id). Synth recreates it with a Route 53 lookup.
- **The `aws-foundation` repo** (sibling, its own stack) owns the `*.gnlfamily.com` CloudFront certificate this stack reads from SSM (`/foundation/certificate/gnlfamily-wildcard`) and the account's budget alert. It must be deployed, and the parameter must exist, before a gnl-books change that uses it is merged.
- AWS Backup copies the DSQL cluster daily and keeps each copy 35 days (see "Backups and restore"). The cluster, the backup vault and the pool are RETAIN; the cluster and the pool also have deletion protection.

## The diff on a PR

A PR that touches the stack, a migration or what the Lambdas bundle gets an **Infra diff** run (`infra-diff.yml`), whose summary shows what merging would change in the live stack. It is not a required check. It reads the live template with the role `gnl-books-infra-diff`, which can do nothing else but look up hosted zones. It compares templates only, so "replace" is what CDK knows about each resource type; CloudFormation is not asked. It also shows anything on `main` that is not deployed yet.

After the deploy that makes the role, the owner does this once (about 3 minutes):

1. Get the role's ARN (read-only). It holds the account id: keep it out of the repo, issues and PRs.

   ```bash
   aws iam get-role --role-name gnl-books-infra-diff --query Role.Arn --output text
   ```

2. On GitHub: **Settings → Secrets and variables → Actions → New repository secret**, named `AWS_DIFF_ROLE_ARN`, with the ARN as its value. A **repository** secret, not one of the `production` environment.
3. Check it on the next PR that changes `infra/`, or push a commit to an open one. Its **Infra diff** run should pass both jobs, and the run's summary should start "What this PR changes in the live stack". A run that says `Infra diff skipped` did not see the secret.

## Changing the origin header secret

The API accepts the secret's current value and the one before it, so the site stays up if these steps are done in order. They have not been tried against AWS. **Do not put a second new value until step 3 has passed:** only one older value is kept, so CloudFront's would be neither, and the API would refuse everything.

Run in one shell with AWS credentials and `export AWS_REGION=us-west-2`. Start with:

```bash
SECRET=$(aws cloudformation describe-stack-resources --stack-name GnlBooksStack --output text \
  --query "StackResources[?starts_with(LogicalResourceId,'OriginHeaderSecret')].PhysicalResourceId")
DISTRIBUTION=$(aws cloudformation describe-stack-resources --stack-name GnlBooksStack --output text \
  --query "StackResources[?ResourceType=='AWS::CloudFront::Distribution'].PhysicalResourceId")
```

1. Put in a new value. It prints the new version's ID, for step 2; the value is not printed:

   ```bash
   aws secretsmanager put-secret-value --secret-id "$SECRET" --query VersionId --output text \
     --secret-string "$(aws secretsmanager get-random-password --password-length 64 --exclude-punctuation --query RandomPassword --output text)"
   ```

2. Make CloudFront read it. CloudFormation reads the value again only when the distribution itself changes, so open a PR that adds this line to `infra/lib/gnl-books-stack.ts`, directly under `domainNames: [SITE_DOMAIN],` (or replaces the ID in it, if the line is there), and merge it:

   ```ts
   comment: 'Origin header secret version <VERSION_ID>',
   ```

3. Once the deploy has succeeded, check that CloudFront has the current value (neither value is printed), then open the site and sign in:

   ```bash
   if sent=$(aws cloudfront get-distribution-config --id "$DISTRIBUTION" --output text \
       --query "DistributionConfig.Origins.Items[].CustomHeaders.Items[] | [?HeaderName=='X-Origin-Verify'].HeaderValue | [0]") &&
     current=$(aws secretsmanager get-secret-value --secret-id "$SECRET" --query SecretString --output text) &&
     [ -n "$sent" ] && [ "$sent" = "$current" ]
   then echo 'CloudFront has the current value'
   else echo 'NOT confirmed: the values differ, or one could not be read'
   fi
   unset sent current
   ```

   If it says `NOT confirmed`, do not put another value in the secret. Fix any error the commands printed and run the check again. If there was none, see whether the deploy succeeded and whether the comment line really changed.

**If the value has leaked**, it still works after one change. Do all three steps twice. A running copy of the API also keeps what it last read until a request arrives with a value it does not know, so in the second PR also change the function: add `description: 'Restarted for origin secret version <VERSION_ID>',` to the `GraphqlFunction` properties (or replace the ID in it), which makes every copy start afresh.

## Deploy and verify

1. Merge to `main`. `ci.yml` runs the checks on that commit, then its `deploy` job deploys it (web build, `cdk diff`, `cdk deploy`, about 3 minutes). Deploys never overlap; if several merges land during one, only the newest waiting run goes ahead (it contains the others) and the skipped runs show as cancelled. To re-deploy, use **Actions → CI → Run workflow** on `main`, never "Re-run jobs" on an older run: that would deploy the older commit, and the deploy job refuses any commit that is no longer the head of `main`.
2. Local fallback, with the owner's go-ahead: `yarn typecheck && yarn test && yarn build:web && cd infra && yarn cdk diff && yarn cdk deploy` under `assume`.
3. Verify from logs (no sign-in needed): the migration runner's log (`/gnl-books/migrations`) shows `applying NNNN_…` and `applied N migration(s)`; the API's log (`/gnl-books/api`) has no `ERROR`/`denied`/`42501`/`AccessDenied`; the API role's policy has `dsql:DbConnect` (not admin). Anything needing a signed-in user (the browser flows) the owner checks and reports.
4. A new migration is applied by the runner on deploy, so the API briefly runs old code against the new schema; write migrations additively (nullable columns, new tables).

Incident to know about: on 2026-11-11 a GitHub Actions outage left runs queued with no jobs for hours and ended one deploy run in `startup_failure`; the workflow files were fine. If a deploy "doesn't start", check githubstatus.com and the repo's Actions tab before suspecting the workflow, then re-run once healthy.

## Logs

The stack keeps these CloudWatch log groups for 90 days: `/gnl-books/api`, `/gnl-books/requests` (one line for each API request), `/gnl-books/migrations`, `/gnl-books/pre-sign-up` and `/gnl-books/site-deployment`. The pre sign-up function's group has its errors and refusals (see "Sign-up cap").

If a deploy fails saying one of them already exists, a rolled-back deploy left it behind: delete it (`aws logs delete-log-group --log-group-name <NAME> --region us-west-2`) and run the workflow again.

Before reverting the change that made these groups, or removing `logGroup` from a function that has one, delete the old `/aws/lambda/GnlBooksStack-…` groups of `GraphqlFunction`, `MigrationRunner` and `CustomCDKBucketDeployment` (only the affected ones for a single function): CDK makes them again, and the deploy fails on names that exist.

Groups under `/aws/lambda/GnlBooksStack-` are not held to 90 days by the stack: the ones it used before (kept two years), and those of two CDK helper functions (migration trigger, bucket cleanup), which cannot be given a group and keep logs forever. After the deploy that made the new groups, set them all to 90 days:

```bash
aws logs describe-log-groups --region us-west-2 --log-group-name-prefix /aws/lambda/GnlBooksStack- \
  --query 'logGroups[].logGroupName' --output text | tr '\t' '\n' |
  while read -r name; do
    aws logs put-retention-policy --region us-west-2 --log-group-name "$name" --retention-in-days 90
  done
```

To delete them instead, put `aws logs delete-log-group --region us-west-2 --log-group-name "$name"` in the loop. A helper that runs again makes a new group that is kept forever.

## Alerts

The stack sends alarms and failed backups to one SNS topic. **Nobody gets them until an address is subscribed.** Subscribe once (the address stays out of the repo):

```bash
aws sns subscribe --region us-west-2 --protocol email --notification-endpoint <EMAIL> \
  --topic-arn "$(aws cloudformation describe-stacks --region us-west-2 --stack-name GnlBooksStack --output text \
    --query "Stacks[0].Outputs[?OutputKey=='AlertTopicArn'].OutputValue")"
```

Then **open the email AWS sends and confirm**. Nothing is delivered before that.

To test, set an alarm off by hand. An `ALARM` email should arrive, then an `OK` email within a few minutes, when CloudWatch next evaluates it:

```bash
aws cloudwatch set-alarm-state --region us-west-2 --alarm-name 'gnl-books API errors logged' \
  --state-value ALARM --state-reason 'Testing the alert email'
```

If no email comes, the alarm's History tab in CloudWatch says whether sending it failed.

The alarm limits, like the stack's other settings (how long logs and backups are kept, the API's rate limit), are in `infra/lib/config.ts`; the tests and the table below state them too.

| Alarm | Fires when | What it means, and where to look |
| :- | :- | :- |
| `gnl-books API errors logged` | 5 or more error lines in 15 minutes | Requests are failing inside the API, which still answers 200. `/gnl-books/api`. |
| `gnl-books API crashed or timed out` | 3 or more Lambda errors in 15 minutes | The function crashed or ran past its timeout. `/gnl-books/api`. |
| `gnl-books API unreachable` | 5 or more HTTP 5xx in 15 minutes | The app cannot get answers. `/gnl-books/requests`, then `/gnl-books/api`. |
| `gnl-books API throttled` | 1 or more throttled Lambda calls in 5 minutes | Lambda had no capacity. Check the account's concurrency quota and its other users. |
| `gnl-books many refused requests` | 100 or more HTTP 4xx in 5 minutes | A broken client, someone probing, or the API's rate limit (429). `/gnl-books/requests`. |
| `gnl-books API slow` | the slowest tenth of calls took over 8 seconds, two 15-minute periods running (periods under 10 calls don't count) | `/gnl-books/requests` has each request's time. |
| `gnl-books migration failed` | any error in the migration runner | The deploy failed. `/gnl-books/migrations`. |
| `gnl-books sign-up failing` | the pre sign-up function logs a database error, a timeout or a crash, once | People may be unable to sign up. `/gnl-books/pre-sign-up`; to let them in meanwhile, see "Sign-up cap". |
| `gnl-books sign-up cap reached` | a sign-up is refused because the hour is full, once | New sign-ups are refused until the next clock hour. The Cognito user pool lists who signed up. |

A failed or expired backup job sends an email too, for any backup job in the account and region. It is not an alarm, so it has no `OK` email and `set-alarm-state` cannot test it.

## Sign-up cap

At most 20 people can sign up in a clock hour. Cognito calls the function `infra/lambda/preSignUp.ts` before each new sign-up; signing in, staying signed in and resetting a password don't call it. Making a user by hand (`admin-create-user`) does call it and passes uncounted, but can still fail if the function can't start or times out.

**What people see** on the sign-up page: "Too many people are signing up right now. Please try again in an hour." If the count itself fails: "We couldn't sign you up just now. Please try again later." Cognito likely puts "PreSignUp failed with error " in front of these (_untried_ here).

**To change the cap**, edit `SIGN_UPS_PER_HOUR` in `packages/core/src/signUps.ts`, and the tests that expect 20. Merging deploys it.

**To disconnect it in a hurry**, without a deploy (_untried_): in the Cognito console, open the user pool `gnl-books`, then Extensions, and delete the pre sign-up trigger. Sign-ups then have no cap. Do not use `aws cognito-idp update-user-pool` for this: it sets every setting you don't pass back to its default.

A later deploy that changes the user pool may connect it again (_untried_). To keep it off, also remove the `addTrigger` line from `infra/lib/gnl-books-stack.ts` in a PR, with the two tests in `infra/test/gnl-books.test.ts` that expect it ("is called before a sign-up, …" and "may be invoked by Cognito …").

## Email (SES)

This stack makes nothing for sending email, and the user pool still uses Cognito's own sender.

The shared sender is the `gnlfamily.com` SES identity in `aws-foundation`, for every project. This app may send as `gnl-books <no-reply@gnlfamily.com>`; nothing receives there, so replies bounce. "Sending email" in the `aws-foundation` README says how to get permission to send, how to point a user pool at it, how to check that SES has verified the domain, and what the projects share (reputation and sending limits).

If not done yet, the owner asks for production access: in the SES console, region `us-west-2`, choose **Request production access**. Do not pick the "Pro" or "Enterprise" plan, which have a monthly fee.

- Type: transactional.
- Website: `https://books.gnlfamily.com`
- Text to paste:

  > A family reading tracker. We only send sign-up confirmation and password reset codes, through Amazon Cognito, to people who just asked for one. No marketing and no lists. A few emails a day. Bounces and complaints are handled by the account-level suppression list.

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens grouped PRs once a month for npm and GitHub Actions. **A Dependabot PR is a notice, not something to merge:** agents only act on work from the owner's account. The principal opens an issue for it, an engineer makes the same update on a `claude/` branch, and it is reviewed like any other change. Dependabot closes its own PR once the update is on `main`.

It does not move `@aws-cdk/aws-dsql-alpha`, which only publishes prereleases. When redoing an AWS CDK update, move it to the release that matches `aws-cdk-lib`.

Security updates also need **Dependabot alerts** and **Dependabot security updates** turned on in the repo's settings, which only the owner can do. Their PRs are handled the same way.

## Backups and restore

A copy goes to the vault `gnl-books` at 09:00 UTC daily and is kept 35 days. A restore makes a **new** cluster and leaves the old one alone. A failed or expired backup job sends an email (see "Alerts").

**A restore has not been tried yet.** No command here has been run against AWS. _Unchecked_ marks what could not be checked at all.

Run everything in one shell with AWS credentials (`assume`, see "Access and environment"). Start with this; it ends by printing the endpoint of the **live** cluster, the one the app connects to. A cluster's id is its endpoint up to the first dot.

```bash
export AWS_REGION=us-west-2
dsql_psql() {
  local host=$1; shift
  PGPASSWORD=$(aws dsql generate-db-connect-admin-auth-token --hostname "$host") PGSSLMODE=require \
    psql -h "$host" -U admin -d postgres "$@"
}
live_endpoint() {
  local fn=$(aws cloudformation describe-stack-resources --stack-name GnlBooksStack --output text \
    --query "StackResources[?ResourceType=='AWS::Lambda::Function' && starts_with(LogicalResourceId,'GraphqlFunction')].PhysicalResourceId")
  if [ -z "$fn" ] || [ "$fn" = None ]; then
    echo 'ERROR: live_endpoint found no API function' >&2
    return 1
  fi
  aws lambda get-function-configuration --function-name "$fn" \
    --query Environment.Variables.DSQL_ENDPOINT --output text
}
live_endpoint
```

### 1. See that backups run

```bash
aws backup list-backup-jobs --by-backup-vault-name gnl-books \
  --query 'BackupJobs[].[CreationDate,State,StatusMessage]' --output table
aws backup list-recovery-points-by-backup-vault --backup-vault-name gnl-books \
  --query 'RecoveryPoints[].[CreationDate,Status,RecoveryPointArn]' --output text
```

### 2. Restore to a new cluster

The plan's own role cannot restore, so AWS Backup needs a second one. Make it once:

```bash
aws iam create-role --role-name gnl-books-restore --assume-role-policy-document \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name gnl-books-restore \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores
```

Pick a `<RECOVERY_POINT_ARN>` from step 1, from before the damage. The `--metadata` value is _unchecked_: if it is rejected, see what `get-recovery-point-restore-metadata` prints, or restore from the AWS Backup console.

```bash
aws backup start-restore-job --recovery-point-arn <RECOVERY_POINT_ARN> \
  --iam-role-arn arn:aws:iam::<AWS_ACCOUNT_ID>:role/gnl-books-restore \
  --metadata '{"regionalConfig":"[{\"region\":\"us-west-2\",\"isDeletionProtectionEnabled\":true}]"}'
```

Only if that was rejected:

```bash
aws backup get-recovery-point-restore-metadata --backup-vault-name gnl-books \
  --recovery-point-arn <RECOVERY_POINT_ARN>
```

Repeat this until it says `COMPLETED`. The new cluster's id ends the ARN it prints.

```bash
aws backup describe-restore-job --restore-job-id <RESTORE_JOB_ID> \
  --query '[Status,StatusMessage,CreatedResourceArn]'
```

```bash
aws dsql update-cluster --identifier <NEW_CLUSTER_ID> --deletion-protection-enabled
```

Then copy rows back (step 3) or move the app (step 4).

### 3. Bring back one family's rows

This adds rows missing from the live database and leaves existing ones alone, even if their values are wrong. It also brings back books and readers deleted on purpose since the backup. **Look for `ERROR` in the output**: `psql` carries on and exits successfully. A removed book stays in the database, marked with `removed_at`, until it is deleted for good (at the family's first removal a day or more later). While it is there this doesn't bring it back, as the row is not missing: after the copy, clear the mark with `update shelf_entries set removed_at = null where id = '<ENTRY_ID>'`. A book removed and added again keeps only its new entry, and its old reads and progress rows fail with an `ERROR`. Skips `join_requests` and `join_attempts` (both matter for a week at most), `join_askers` (the app refills it), `sign_up_hours` (holds a day at most) and `alexa_devices` (unused). Tried on a local Postgres, _unchecked_ on DSQL. The file holds family data: keep it out of the repo.

It also brings back reads removed since the backup. Goals count them, but the entry's own count and finish date don't change. The query after the block lists the books this happened to.

```bash
dsql_psql <NEW_ENDPOINT> -c 'select id, name, created_at from families'
dsql_psql <NEW_ENDPOINT> -At -v family=<FAMILY_ID> > ~/gnl-books-rows.sql <<'SQL'
\set insert 'insert into %I select * from json_populate_record(null::%I, %L) on conflict do nothing;'
select format(:'insert', 'families', 'families', row_to_json(t)) from families t where id = :'family';
select format(:'insert', 'accounts', 'accounts', row_to_json(t)) from accounts t where family_id = :'family';
select format(:'insert', 'profiles', 'profiles', row_to_json(t)) from profiles t where family_id = :'family';
select format(:'insert', 'books', 'books', row_to_json(t)) from books t where id in
  (select e.book_id from shelf_entries e join profiles p on p.id = e.profile_id where p.family_id = :'family');
select format(:'insert', 'shelf_entries', 'shelf_entries', row_to_json(t)) from shelf_entries t where profile_id in
  (select id from profiles where family_id = :'family');
select format(:'insert', 'reads', 'reads', row_to_json(t)) from reads t where shelf_entry_id in
  (select e.id from shelf_entries e join profiles p on p.id = e.profile_id where p.family_id = :'family');
select format(:'insert', 'progress_events', 'progress_events', row_to_json(t)) from progress_events t where shelf_entry_id in
  (select e.id from shelf_entries e join profiles p on p.id = e.profile_id where p.family_id = :'family');
select format(:'insert', 'reading_goals', 'reading_goals', row_to_json(t)) from reading_goals t where profile_id in
  (select id from profiles where family_id = :'family');
SQL
dsql_psql <LIVE_ENDPOINT> -f ~/gnl-books-rows.sql
```

Books whose count of reads differs from their rows in `reads`:

```bash
dsql_psql <LIVE_ENDPOINT> -v family=<FAMILY_ID> <<'SQL'
select p.name, b.title, e.id as entry_id, e.read_count, count(r.id) as read_rows
from shelf_entries e
join profiles p on p.id = e.profile_id
join books b on b.id = e.book_id
left join reads r on r.shelf_entry_id = e.id
where p.family_id = :'family'
group by p.name, b.title, e.id, e.read_count
having e.read_count <> count(r.id);
SQL
```

### 4. Move the app to the restored cluster

Anything written after the backup is not in the new cluster.

```bash
aws dsql get-cluster --identifier <NEW_CLUSTER_ID> --query endpoint --output text
aws dsql get-vpc-endpoint-service-name --identifier <NEW_CLUSTER_ID> --query serviceName --output text
```

Open a PR that, in `infra/lib/gnl-books-stack.ts`, changes the type of `cluster` to `dsql.ICluster` and replaces the whole `this.cluster = new dsql.Cluster(...)` statement with:

```ts
this.cluster = dsql.Cluster.fromClusterAttributes(this, 'RestoredCluster', {
  clusterIdentifier: '<NEW_CLUSTER_ID>',
  clusterEndpoint: '<NEW_ENDPOINT>',
  vpcEndpointServiceName: '<SERVICE_NAME>',
});
```

In the same PR, update the six tests in `infra/test/gnl-books.test.ts` that expect a cluster the stack made (the `database` block, "runs the trigger only after the cluster exists", "selects the cluster by its ARN"). Merging deploys:

- The API, all three IAM grants and the backup plan switch to the new cluster. The old cluster leaves the stack but is not deleted (RETAIN).
- The migration runner reruns, and `provisionAppRole` and `provisionSignUpRole` create `gnl_books_app` and `gnl_books_sign_up` and map the functions' IAM roles to them if anything is missing. Whether a restore brings them over is _unchecked_.
- Then `live_endpoint` should print the new endpoint. Check the logs ("Deploy and verify", step 3). If the runner was refused access, IAM may not have caught up (_unchecked_): run the workflow again.

### 5. Delete afterwards

Delete only a cluster the app no longer uses: the restored one after step 3, or the old one after step 4, **once the deploy that moved the app has succeeded** and nothing more is needed from it. First see which is live. This must print exactly one endpoint: **stop if it prints nothing, an error or `None`, or if the id you are about to delete is in it**.

```bash
live_endpoint
```

```bash
aws dsql update-cluster --identifier <UNUSED_CLUSTER_ID> --no-deletion-protection-enabled
```

```bash
aws dsql delete-cluster --identifier <UNUSED_CLUSTER_ID>
```

Then remove the restore role and the rows file:

```bash
aws iam detach-role-policy --role-name gnl-books-restore \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores
aws iam delete-role --role-name gnl-books-restore
rm -f ~/gnl-books-rows.sql
```

The vault stays if the stack is torn down, and its name is fixed, so creating the stack again fails until the vault is imported or renamed.

### The first try (owner)

1. Check that AWS Backup is on for Aurora DSQL here. The setting's name, `DSQL`, is _unchecked_: use the one this prints.

   ```bash
   aws backup describe-region-settings --query ResourceTypeOptInPreference
   ```

   Only if it is `false`:

   ```bash
   aws backup update-region-settings --resource-type-opt-in-preference DSQL=true
   ```

2. Take one backup on demand. `<CLUSTER_ID>` is from the first command, `<ROLE_NAME>` from the second.

   ```bash
   live_endpoint
   aws cloudformation describe-stack-resources --stack-name GnlBooksStack --output text \
     --query "StackResources[?starts_with(LogicalResourceId,'BackupPlanClusterSelectionRole')].PhysicalResourceId"
   ```

   ```bash
   aws backup start-backup-job --backup-vault-name gnl-books --lifecycle DeleteAfterDays=35 \
     --resource-arn arn:aws:dsql:us-west-2:<AWS_ACCOUNT_ID>:cluster/<CLUSTER_ID> \
     --iam-role-arn arn:aws:iam::<AWS_ACCOUNT_ID>:role/<ROLE_NAME>
   ```

   Repeat this until it says `COMPLETED`:

   ```bash
   aws backup describe-backup-job --backup-job-id <BACKUP_JOB_ID> --query '[State,StatusMessage]'
   ```

3. Restore it (step 2 above).
4. Count the rows in both clusters (`<LIVE_ENDPOINT>` is what `live_endpoint` prints). They should match unless someone used the app in between.

   ```bash
   for table in families accounts profiles books shelf_entries progress_events reading_goals; do
     for endpoint in <LIVE_ENDPOINT> <NEW_ENDPOINT>; do
       dsql_psql "$endpoint" -Atc "select '$table', '$endpoint', count(*) from $table"
     done
   done
   ```

5. Delete the restored cluster (step 5 above), then note here that the restore was tried.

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
