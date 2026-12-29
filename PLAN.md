# Family Library — a private Goodreads for the GNL family, with Alexa

## Context

The family wants a shared place to track what each person has read, how they rated it, and what's next — a small private Goodreads. The kids shouldn't have real Goodreads accounts yet, but the reading history they build should **follow them to a real account when they're older**. On top of that, the app should reach the household's Echo devices: a widget on the Echo Show 15 the kids can touch, and voice updates from any Echo Dot.

This is also a deliberate learning project. Infrastructure stays on AWS (the domain is in Route 53), but the stack is chosen for what's worth learning, not for what `gnl-lambdas` already does.

### The Goodreads API is gone — and the CSV is a better bridge anyway

Goodreads stopped issuing developer keys on 2020-12-08 and wound down existing ones; calls that used to work return `403`, and Amazon has announced no replacement. Wrapping real Goodreads accounts is off the table.

Their **CSV import still works**, so that's the migration path, and it's a stronger guarantee than an API would have been — it depends on no running service. The load-bearing design constraint:

> The per-person data model is a **superset of the Goodreads export CSV**. Graduating a kid to real Goodreads is one download → one upload, carrying their whole history, ratings, shelves, and reviews.

### What the Alexa research changed

- **Custom skills are alive.** Alexa+ added AI-native SDKs (Action, Web Action, Multi-Agent) but classic ASK custom skills remain supported, and nothing skill-, widget-, personalization-, or account-linking-related is on the deprecated list. Recent removals are unrelated (Routines Kit, Smart Home API v2).
- **No certification needed.** A skill left in **development stage** runs on devices registered to the same Amazon account as the developer account. No store listing, no privacy policy, and none of the Kids-category restrictions that would otherwise forbid account linking in a child-directed skill.
- **Alexa can tell which adult is talking.** `context.System.person.personId` carries a stable per-person ID when the skill declares the personalization permission and the speaker has a Voice ID with Personalize skills on. Verified on an adult profile; **kids are refused** (Amazon Kids mode), even on an adult-profile device, so voice is adult-only. See "Spike results" below.
- **Widgets are real but the riskiest piece.** Third-party widgets are supported and survived the Alexa+ home-screen redesign, but they use a *subset* of APL, must be associated with a skill, and are updated through the **Data Store REST API** rather than normal skill responses — a genuinely different programming model. Treated below as a spike, not a v1 promise.

**The architectural consequence:** three clients (web, voice, widget) share one dataset, so this needs a **real shared API**. That's the concrete reason to break from the `gnl-lambdas` shape, where Next.js Server Components read DynamoDB directly — a pattern that cannot extend to a Lambda-hosted skill and a Data Store-fed widget.

### Decisions

| Area | Choice |
|---|---|
| Infra | AWS CDK v2, **us-west-2**, account `<AWS_ACCOUNT_ID>` |
| Domain | `books.gnlfamily.com` (hosted zone `<HOSTED_ZONE_ID>` already exists) |
| Database | **Aurora DSQL** — serverless Postgres, permanent free tier, scale-to-zero |
| API | **GraphQL in one Lambda** — Pothos (code-first schema) + Apollo Server 5 |
| Frontend | **Vite + React Router 8 SPA** on S3 + CloudFront |
| Auth | **Cognito** user pool — web sign-in *and* Alexa account linking (OAuth2) |
| Book metadata | **Hardcover GraphQL**, behind a swappable `BookSource` interface |
| Voice | ASK custom skill (development stage), **adult-only** (kids are refused in Amazon Kids mode); reader resolved by `personId` if available, otherwise "who's reading?" |
| v1 scope | Shelves + ratings + reviews · progress + yearly goals · per-person Goodreads CSV export · Alexa voice logging |
| Out of v1 | Family activity feed, barcode scanning, recommendations |

**Cost:** DSQL free tier is 100k DPUs + 1 GB/month with no expiry and true scale-to-zero; Lambda and CloudFront are free at this volume; a couple of adult Cognito users sits in the free tier. Effectively $0/month.

---

## Repo layout

New repo `~/development/personal-projects/gnl-books`, a Yarn-workspaces monorepo. **Step one is `git init` plus this document committed as `PLAN.md` at the repo root**, so the design travels with the code.

```
gnl-books/
├── PLAN.md                 # this document
├── infra/                  # CDK app (single stack, sectioned)
│   ├── bin/gnl-books.ts
│   └── lib/gnl-books-stack.ts
├── packages/
│   ├── core/               # domain logic, Kysely queries, DSQL connection, Hardcover client, CSV
│   ├── graphql/            # Pothos schema + Apollo Server Lambda handler
│   ├── alexa/              # ask-sdk-core handlers + interaction model JSON
│   ├── web/                # Vite + React Router 8 SPA
│   └── widget/             # APL widget document + Data Store updater
└── db/migrations/          # numbered .sql files
```

`packages/core` is the keystone: **both the GraphQL Lambda and the Alexa Lambda import it directly** rather than the skill calling the API over HTTP. That keeps one implementation of the business rules and avoids a Lambda→API→Lambda hop inside Alexa's ~8-second response budget.

Conventions worth carrying over from `gnl-lambdas`: `.nvmrc` → `24`, `.npmrc` pinning `registry=https://registry.npmjs.org/` (the JFrog gotcha), `NodejsFunction` with no bundling config, grant-based IAM, `RemovalPolicy.RETAIN` on stateful resources, and CI copied from `.github/workflows/` using the existing OIDC role `arn:aws:iam::<AWS_ACCOUNT_ID>:role/github-deploy`.

> Account-specific identifiers (`<AWS_ACCOUNT_ID>`, `<HOSTED_ZONE_ID>`) are placeholders. Real values come from the deploy environment, not from this document or the repo: the account from `CDK_DEFAULT_ACCOUNT`, and the hosted zone from `HostedZone.fromLookup` by domain name. The lookup caches into `cdk.context.json`, which is gitignored because its keys contain the account ID.

**Testing moves to Vitest** (not Mocha) — it's native to the Vite toolchain, handles ESM/TS without ceremony, and works for React component tests too.

---

## Database — Aurora DSQL

A real relational schema. DSQL gained **foreign keys, sequences, and identity columns in September 2026**, with full `NO ACTION`/`RESTRICT`/`CASCADE`/`SET NULL`/`SET DEFAULT` actions and deferrable constraints — so no compromise on referential integrity.

```sql
create table families (
  id uuid primary key,
  name text not null,
  parent_pin_hash text not null,
  created_at timestamptz not null default now(),
  -- Added later (nullable: DSQL rejects NOT NULL/DEFAULT on ADD COLUMN), as are
  -- failed_pin_attempts, pin_locked_until and pin_lockouts_in_a_row for the PIN lockout.
  timezone text                         -- IANA zone; null = America/Chicago
);

-- Cognito users (the adults). Kids never get accounts.
create table accounts (
  cognito_sub text primary key,
  family_id uuid not null references families(id) on delete cascade,
  created_at timestamptz not null default now(),
  email text                            -- verified, lower-cased; how a join request names a parent
);

-- A signed-in user with no family asking to join one. A parent approves (making an
-- accounts row) or denies it (denied_at is set and created_at restarts, so the
-- requester can be told). One per user; only the newest 7 days count.
create table join_requests (
  id uuid primary key,
  cognito_sub text not null,
  email text not null,
  family_id uuid not null references families(id) on delete cascade,
  created_at timestamptz not null default now(),
  denied_at timestamptz                 -- null = still open
);

-- One row per person who has asked, written first so their asks run one after another.
create table join_askers (
  cognito_sub text primary key,
  turns integer not null
);

-- One row for each time someone asked to join, for the limits on asking again.
create table join_attempts (
  id uuid primary key,                  -- same as the request's, when one was recorded
  cognito_sub text not null,
  family_id uuid references families(id) on delete cascade,  -- null = no family found
  created_at timestamptz not null default now(),
  denied_at timestamptz
);

-- Everyone who reads, kids included.
create table profiles (
  id uuid primary key,
  family_id uuid not null references families(id) on delete cascade,
  name text not null,
  emoji text,
  color text,
  is_parent boolean not null default false,
  alexa_person_id text unique,          -- voice profile → profile
  created_at timestamptz not null default now()
);

-- Shared metadata cache, one row per book across the whole family.
create table books (
  id uuid primary key,
  source text not null,                 -- 'hardcover' | 'manual'
  source_id text,
  title text not null,
  subtitle text,
  authors jsonb not null default '[]',  -- ordered array of names; DSQL has no array column types
  isbn13 text, isbn10 text,
  pages int, publisher text, binding text,
  release_year int, original_pub_year int,
  cover_url text,
  series_name text, series_position numeric,
  description text,
  cached_at timestamptz not null default now()
);
create unique index books_source_idx on books (source, source_id);

create table shelf_entries (
  id uuid primary key,
  profile_id uuid not null references profiles(id),  -- no cascade: see the 3,000-row limit below
  book_id   uuid not null references books(id),
  shelf text not null,                  -- 'to-read' | 'currently-reading' | 'read'
  rating smallint,                      -- 1..5, null = unrated
  review text,
  private_notes text,
  date_added date not null default current_date,
  date_started date,
  date_read date,
  read_count int not null default 1,
  current_page int,
  owned boolean not null default false,
  tags jsonb not null default '[]',     -- array of strings
  updated_at timestamptz not null default now()
);
create unique index shelf_entries_profile_book_idx on shelf_entries (profile_id, book_id);

-- Optional: labels shared Echo devices ("Kitchen", "Show 15"). Not used to
-- resolve the reader — shared devices can't identify who is speaking.
-- deviceId is regenerated if the skill is disabled and re-enabled, so rows can go stale.
create table alexa_devices (
  device_id text primary key,
  family_id uuid not null references families(id) on delete cascade,
  profile_id uuid references profiles(id) on delete set null,  -- normally null
  label text,                           -- "Kitchen"
  last_seen_at timestamptz not null default now()
);

create table reading_goals (
  profile_id uuid not null references profiles(id) on delete cascade,
  year int not null,
  target int not null,
  primary key (profile_id, year)
);

-- Every "I read 30 pages" — from web, voice, or widget.
create table progress_events (
  id uuid primary key,
  shelf_entry_id uuid not null references shelf_entries(id),  -- no cascade: unbounded, see below
  at timestamptz not null default now(),
  page int,
  pages_read int,
  source text not null                  -- 'web' | 'alexa' | 'widget'
);
```

`shelf` uses the exact Goodreads `Exclusive Shelf` vocabulary, so CSV export is a pass-through rather than a translation.

`progress_events` is deliberately an append-only log rather than just a counter — it's what makes "pages read this week" on the widget and a reading-streak chart possible later, and voice logging has somewhere natural to land.

### DSQL constraints to design around

These are real and will bite if ignored:

- **No array column types** (arrays exist only at query runtime), so `books.authors` and `shelf_entries.tags` are `jsonb`. Filtering by tag happens in app code, which is fine at family scale.
- **A transaction can modify at most 3,000 rows, and that includes `ON DELETE CASCADE`.** Cascade is used only where the child set is small (accounts, profiles, goals, devices). `shelf_entries` and `progress_events` are `NO ACTION`, so deleting a profile is a batched delete in app code, children first.
- **The migrations in `db/migrations/` are one statement per file**, because DSQL allows one DDL statement per transaction. `default now()` / `current_date` are not documented as supported; the first live run is what confirms them.

- **Primary keys are random UUIDv4**, generated in app code. Explicitly **not** UUIDv7 — DSQL auto-partitions by key range, so time-ordered IDs create a write hotspot. Random is what you want here.
- **Optimistic concurrency control, not locks.** Conflicts surface as `SQLSTATE 40001` / `OC000` / `OC001` at commit. `packages/core` has a single `withRetry()` wrapper (exposed as `withTransaction()`) with exponential backoff around every transaction, and all transaction logic must be idempotent. This is non-negotiable, not an optimization.
- **DDL and DML must be in separate transactions, and a transaction may contain only one DDL statement.** This shapes the migration runner.
- **Max 3,000 rows modified per transaction.** Fine at family scale, but chunk any bulk seeding.
- **Connections time out after 1 hour**, and IAM auth tokens default to 15 minutes. Use the official `@aws/aurora-dsql-node-postgres-connector`, which wraps `pg` and handles token generation and rotation; treat connections as disposable.
- **No triggers, no PL/pgSQL** (SQL functions only), **no temp tables**, **no `TRUNCATE`**. Use `CREATE INDEX ASYNC` instead of `CREATE INDEX`.
- One database (`postgres`) per cluster; isolation fixed at `Repeatable Read`; `C` collation; UTC.

### Migrations

Numbered `.sql` files in `db/migrations/`, applied by a Lambda invoked via `triggers.Trigger` on deploy — the same one-shot pattern as `MortgageRatesBackfillTrigger` in `gnl-lambdas`, but with `executeOnHandlerChange: true`. A `schema_migrations` table tracks applied versions. The runner must execute **one DDL statement per transaction** and retry `OC001` ("schema has been updated by another transaction"), which is routine during migrations.

---

## API — Pothos + Apollo Server 5 in one Lambda

`packages/graphql`:

- **Pothos** (`@pothos/core`) builds the schema code-first in TypeScript, so types flow from the database layer to the schema without a separate SDL file. Add `@pothos/plugin-scope-auth` for `isParent` gating, which maps cleanly onto the parent-PIN requirement.
- **Apollo Server 5** serves it, via `@as-integrations/aws-lambda` (v4.x supports AS5) using `startServerAndCreateLambdaHandler` with `handlers.createAPIGatewayProxyEventV2RequestHandler()`.
- **Two entry points, one schema.** `src/schema.ts` assembles the Pothos schema from `src/schema/`; `src/lambda.ts` wraps it for Lambda; `src/dev.ts` runs `startStandaloneServer` from `@apollo/server/standalone` for local work. The duplication is a handful of lines — keep *all* logic behind `schema.ts` so the two stay honest.
- **Auth:** `aws-jwt-verify` (official AWS library) validates the Cognito token from `Authorization: Bearer`, in Apollo's `context` function. Resolver context is `{ cognitoSub, familyId, isParent }`. Every query is scoped by `familyId` at the data layer — **never trust an ID from the client**.
- **Kysely** for type-safe SQL. Not an ORM: it generates exactly the SQL you write, which matters when the dialect has DSQL's quirks. Types are generated from the live schema.
- Optional later: point the schema at **GraphOS** for a schema registry and CI schema checks — a genuine benefit of this choice, and an easy add once the schema settles.

Schema sketch:

```graphql
type Query {
  me: Account!
  family: Family!
  profile(id: ID!): Profile
  searchBooks(query: String!, limit: Int): [BookSearchResult!]!
  book(id: ID!): Book
}

type Mutation {
  addToShelf(profileId: ID!, book: BookInput!, shelf: Shelf!): ShelfEntry!
  rateBook(shelfEntryId: ID!, rating: Int): ShelfEntry!   # 1-5; null clears
  reviewBook(shelfEntryId: ID!, review: String!): ShelfEntry!   # blank clears; max 5000 chars
  logProgress(shelfEntryId: ID!, page: Int, pagesRead: Int, source: ProgressSource!): ShelfEntry!   # exactly one of page / pagesRead
  finishBook(shelfEntryId: ID!, dateRead: String, rating: Int): ShelfEntry!   # YYYY-MM-DD, never after the family's today
  setGoal(profileId: ID!, year: Int!, target: Int!): ReadingGoal!
  addManualBook(input: ManualBookInput!): Book!        # for a book the catalog can't find; shelve it by the returned id
  removeFromShelf(shelfEntryId: ID!): Boolean!         # parent-only; deletes the entry and its progress log
  removeGoal(profileId: ID!, year: Int!): Boolean!
  deleteProfile(profileId: ID!): Boolean!              # parent-only; shelf, logs and goals go too; not the last profile
  exportGoodreadsCsv(profileId: ID!): String!        # parent-only
  createProfile(input: CreateProfileInput!): Profile! # parent-only
  setTimezone(timezone: String!): Family!             # parent-only; an IANA name (or UTC); `Family.timezone` reads it; dates already written stay
  linkAlexaPerson(profileId: ID!, personId: String!): Profile!        # parent-only
  linkAlexaDevice(profileId: ID!, deviceId: String!, label: String): AlexaDevice! # parent-only
}
```

**Routing:** the HTTP API is attached to the *same* CloudFront distribution as the SPA, as a second origin at `/graphql`. One domain, so **no CORS** and no separate API subdomain.

---

## Auth — Cognito, shared by web and voice

One user pool. **Adults get Cognito accounts; kids don't** — they're profiles inside a family.

- **Web:** Hosted UI with PKCE via `react-oidc-context`. Long refresh tokens so the family tablet stays signed in. After sign-in, a profile picker ("Who's reading?") sets the active profile client-side.
- **Alexa:** account linking against the same pool — a documented Amazon + Cognito pattern. Authorization endpoint is the Cognito Hosted UI `/oauth2/authorize`, token endpoint `/oauth2/token`, with Amazon's redirect URLs (`pitangui.amazon.com`, `layla.amazon.com`, `alexa.amazon.co.jp`) registered as callbacks. Set refresh-token expiry long (Cognito allows up to 3650 days) so the link doesn't silently rot.
- **Parent PIN** still gates sensitive actions in-app (deleting books, CSV export, profile management; **decided 2026-11-08: not "editing another profile's shelf"**, because a Cognito sign-in maps to the family, not to a profile, so the API cannot tell whose session it is. Any signed-in family member can add, rate, and finish books on any profile's shelf, and the SPA's profile picker is a convenience, not a security boundary) — because once signed in, a kid has the session. Hash with `scrypt` + `timingSafeEqual` from `node:crypto`, stored in `families.parent_pin_hash` as `scrypt$N$r$p$salt$hash`. The API is stateless, so a correct PIN returns a **short-lived signed unlock token** (`unlockParent(pin)`), sent back in an `X-Parent-Token` header; a valid one for that user and family sets `isParent` in the resolver context. It slides (2 minutes, renewed by `renewParentUnlock` on each parent action) up to a 15-minute cap, is HS256-signed with a key in Secrets Manager, and is held in memory by the SPA, which discards it when idle, hidden, or locked. It cannot be revoked server-side. `unlockParent` locks after 5 wrong PINs for 15 minutes, doubling with each lockout in a row up to 4 hours; the right PIN, or 24 hours with no lockout, starts over (`families.failed_pin_attempts`, `pin_locked_until`, `pin_lockouts_in_a_row`). It locks because a 4-digit PIN has only 10,000 values. A 4 to 8 digit PIN is a convenience gate, not an offline-proof secret; the API's Cognito requirement is the real protection. On the voice side, `authenticationConfidenceLevel` on the `person` object can gate parent intents instead.

**First-run bootstrap:** a Cognito user who signs in with no `accounts` row creates a family, becomes its parent profile, and sets the PIN. **Sign-up is open (decided 2026-11-11, so the app can be shown to others).** Cognito verifies the email before anyone can sign in. Beyond a cap on families (`MAX_FAMILIES`, 100), a new user can instead **ask to join a family** by entering a parent's email (`requestToJoin`). The API answers the same whether or not the email belongs to a family, so it cannot be used to find them. A parent sees the request in Settings and approves or denies it with the PIN unlock (`approveJoinRequest` / `denyJoinRequest`); nobody joins a family any other way. Requests last 7 days, a family holds at most 5 open ones, and a user has one at a time (making a family withdraws it). A user can ask 5 times in 24 hours, then gets `LIMIT_REACHED`; for 7 days after a denial their requests to that family are dropped, with the same answer as any other. **A denial is kept** (`denied_at`, with the 7 days restarted) so the requester is told: `joinRequestDenied` is true only after a parent actually denied, so a request to an unknown email and one nobody has answered both still read as false, and nothing about guessed emails leaks. The requester sees "Request declined" and can ask another family or set up their own. While they wait, the page says so, even after a reload (`joinRequestExpiresAt`, the same whoever was named), and checks for the answer by itself. The API verifies Cognito *access* tokens, which carry no email, so it reads the caller's verified email from Cognito (`AdminGetUser` by `sub`) and stores it on `accounts.email` when a family is made or joined. Older accounts get theirs filled in the first time they are used.

---

## Alexa skill — `packages/alexa`

`ask-sdk-core` on a Lambda. Invocation name: **"family library"**.

Request flow: no `accessToken` → return a `LinkAccountCard`. Otherwise verify the Cognito token → `familyId`, then resolve *who is speaking*.

### Spike results (2026-11-03)

A throwaway "Reading Check" skill was built in the developer console and tested on real devices:

| Test | Result |
|---|---|
| Developer console simulator | Works. No `person` object (expected — the simulator has no voice profile) |
| Developer and Echo accounts match | Yes — the skill appears under *Your Skills → Dev* in the Alexa app |
| Adult-profile Echo | **Skill launches.** `person` was absent until the skill's **Skills Personalization** permission was enabled; after that the speaker was recognized |
| Kid's bedroom Dot (Amazon Kids mode) | **Skill is not invokable** — Alexa gives its generic "I don't know how to help with that" |
| Child speaking to an adult-profile Dot | **Same generic refusal.** An adult saying the identical phrase on the same Dot launched the skill and was recognized (`personId` and `deviceId` present), so the device and invocation are fine and the child's voice is the variable |
| Parent Dashboard → child profile → *Manage Apps and Content* | Lists Amazon's catalog of published kid-eligible skills (all off by default). Reading Check was not seen in the screenshots reviewed; skills are not searchable there |

**Decision: voice is a shared-device feature.** Kids' bedroom Dots stay in Amazon Kids mode and do not run this skill. Voice logging happens on adult-profile devices (kitchen Echo, Echo Show 15). Taking bedroom Dots out of Kids mode, or beta-testing the skill into the kids' approval list, were considered and rejected — the first removes protections the family set up deliberately, the second is unverified.

### Identifying the reader on a shared device

The shared device cannot identify the reader, so the skill has to:

1. **`context.System.person.personId`** — when present, map it to a profile via `profiles.alexa_person_id`.
2. **Ask once per session** — *"Who's reading?"* — and cache the answer in session attributes so it's asked at most once per conversation. This is the guaranteed path and the one to build first.

**`personId` status: works for an adult.** It required three things, and the first was easy to miss:

1. The **skill declares the permission** — *Build → Permissions → Skills Personalization* in the developer console, i.e. the manifest scope `alexa::person_id:read`. **Without it no `person` object is sent, whatever the user's settings.** This must be in the checked-in skill manifest for `ask deploy`, not only toggled by hand.
2. The speaker has a **Voice ID**.
3. **Personalize skills** is on for that profile (*Settings → Your Profile & Family → Voice ID → Voice ID settings*).

Verified: with all three, the adult profile on a shared Echo is recognized (`person` present). **Verified for a child: refused.** A child speaking to an adult-profile Dot got the same generic "I don't know how to help with that" as the bedroom Dots, while an adult saying the identical phrase on that Dot worked. A child's Voice ID switches the device into Amazon Kids mode, which only runs published kid-eligible skills. **Voice is therefore adult-only.** Kids use the web app and the Show 15 touch widget.

Reader resolution stays as designed — `personId` first, ask as the fallback — because recognition is imperfect (noise, distance) and an unrecognized speaker must never be guessed.

**Unmapped is the safe default.** Writing a kid's progress to the wrong sibling is the one error that would actually upset someone, so an unrecognized speaker always falls through to asking rather than guessing.

**`alexa_devices` is demoted.** With bedroom Dots out of scope, `deviceId` no longer identifies a reader, since shared devices are shared. The table is now optional: it can label devices ("Kitchen", "Show 15") and track `last_seen_at`, but it is not part of reader resolution. `profile_id` can stay null.

Intents:

| Intent | Example utterance |
|---|---|
| `StartBookIntent` | "I started reading {book}" |
| `LogProgressIntent` | "I read {pages} pages" / "I'm on page {page}" |
| `FinishBookIntent` | "I finished {book}" |
| `RateBookIntent` | "give it {rating} stars" |
| `WhatAmIReadingIntent` | "what am I reading?" |
| `HowAmIDoingIntent` | "how am I doing on my goal?" |
| `AddToWantToReadIntent` | "add {book} to my list" |

Plus the required `AMAZON.Help`/`Cancel`/`Stop`/`Fallback`.

**The key design decision:** the book slot is `AMAZON.SearchQuery`, resolved by fuzzy-matching against **that person's own current shelf** (typically 3–10 books), not against a global catalog. Matching a child's mumbled title against ten known books is a solved problem; matching it against millions is not.

CDK owns the Lambda and grants `alexa-appkit.amazon.com` invoke permission scoped to the skill ID via `eventSourceToken`. The skill itself and its interaction model are managed with the ASK CLI (`ask deploy`) against the checked-in model JSON — simpler than driving `alexa-ask.CfnSkill`, which needs LWA refresh tokens in Secrets Manager. The skill stays in **development stage** permanently.

---

## Widget — `packages/widget` (spike first)

An APL widget for the Echo Show 15: each kid's current book, a progress bar, and their goal ring; tapping sends a `SendEvent` to the skill.

Updates go through the **Data Store REST API**, not skill responses — a Lambda pushes new widget data when a shelf entry or progress event changes.

**Build a hello-world widget and get it rendering on the actual Show 15 before writing any real widget code.** This is the least-documented part of the stack and the only piece whose feasibility isn't fully established. Everything else in this plan works without it.

---

## Book metadata — swappable `BookSource`

In `packages/core/books/`. The seam that keeps Hardcover a single dependency without lock-in:

```ts
export interface BookSearchResult {
  sourceId: string
  title: string
  subtitle?: string
  authors: string[]
  isbn13?: string
  isbn10?: string
  pages?: number
  releaseYear?: number
  coverUrl?: string
  seriesName?: string
  seriesPosition?: number
  description?: string
}

export interface BookSource {
  readonly name: 'hardcover' | 'google' | 'manual'
  search(query: string, opts?: { limit?: number }): Promise<BookSearchResult[]>
  getById(sourceId: string): Promise<BookSearchResult | null>
}
```

**Why Hardcover:** 5,000 req/day free (vs Google Books' 1,000), 60/min, and — decisively — books → editions → ISBNs, authors, covers, and **series** in one graph. Google Books has no series concept, which matters more than it sounds: *Magic Tree House*, *Wings of Fire*, and *Dog Man* are how kids actually think about reading.

- `hardcover.ts` uses the official **`@hardcover/sdk`** (0.x; zero dependencies) instead of hand-written GraphQL, and is the only file that imports it. The SDK paces itself from the API's rate-limit headers, retries reads, throws typed errors, and ships a mock transport. The token comes from Secrets Manager. (Verified against the docs on 2026-11-08; the original plan, written from memory, had hand-rolled POSTs and Hasura-style queries.)
  - **Token scope:** since August 2026 tokens carry scopes. Everything here needs only **`read:catalog`**. Never use an `all` token: it can delete the account if it leaks. Choose a long expiry and note the date.
  - **Search:** `client.search.books(query, { perPage, page, filterBy })`. The hits are Typesense JSON, so `parseHit` reads them as `unknown` and drops (with a warning) anything without an id and a title. Search has a **2-second timeout** (other queries 30 s). Hardcover matches on titles and pads the list (box sets, foreign editions with a handful of readers, and a series' later books sit behind that), so `books/relevance.ts` ranks what comes back: two pages are fetched at once with `compilation:false` (retried without it if that is refused or finds nothing), box sets and hits with under 0.5% of the best match's readers are dropped, the hits that contain the whole phrase (title, subtitle, series, author or ISBN; not other titles, which hold marketing tag lines) come first by readers, then only hits by the same main author or in the same series. Two requests per search against Hardcover's 60 a minute.
  - **Detail:** `books.get(id)` plus `books.editions(id)`. ISBNs, publisher and binding live on **editions**, not on the book, so there is no `default_physical_edition`; the first edition (most-read first) with an ISBN-13 is used. Authors are the contributions with a null or "Author" role (illustrators and narrators are excluded).
  - **Errors:** mapped to `BookSourceError` with a code a UI can act on: `unauthorized` (expired, revoked, or missing scope), `rate_limited` (with `retryAfterSeconds`), `timeout`, `unavailable`.
  - **Limits and terms:** free plan is 5,000 requests/day, burst 10, 60/minute. Requests must run server-side (never in a browser). A public site must have a DMCA takedown policy for cover images; this app is private behind sign-in. Send a User-Agent.
- Every book we touch is **cached into our `books` table**, so the library becomes self-sufficient and the quota stops mattering after first touch.
- **Manual add** covers anything search can't find — which fully neutralizes Hardcover's thinner catalog on obscure and self-published titles.

---

## Goodreads CSV export

`exportGoodreadsCsv(profileId)` returns the CSV as a string (hundreds of rows at most); the browser turns it into a `Blob` and downloads it. Parent-PIN gated.

Emit the **full** Goodreads header, in order:

```
Book Id, Title, Author, Author l-f, Additional Authors, ISBN, ISBN13,
My Rating, Average Rating, Publisher, Binding, Number of Pages,
Year Published, Original Publication Year, Date Read, Date Added,
Bookshelves, Bookshelves with positions, Exclusive Shelf,
My Review, Spoiler, Private Notes, Read Count, Owned Copies
```

Rules in `packages/core/src/csv.ts` (built; `Average Rating`, `Bookshelves with positions`, `Spoiler`, `Private Notes` and `Original Publication Year` are written blank for now):
- `Book Id` blank — Goodreads assigns its own on import.
- Dates as `YYYY/MM/DD` (Goodreads' own export format).
- `My Rating` is `0` when unrated, not blank.
- `Author l-f` derived as `Last, First`; authors past the first go to `Additional Authors`.
- ISBNs **plain**, not Goodreads' `="9780439023481"` Excel-armoring — import accepts plain and it's less fragile.
- **Write both `Bookshelves` and `Exclusive Shelf`.** There's a long-standing Goodreads import bug where `Exclusive Shelf` alone silently fails to apply; populating both is the known workaround.
- Standard escaping: quote any field containing `,`, `"`, or a newline; double internal quotes.

---

## Web app — `packages/web`

Vite (scaffolded with `create-vite`, `react-ts`) + **React Router 8** as a plain client-side router (`createBrowserRouter`; *decided 2026-11-09, replacing framework mode: data comes through Apollo, so route loaders would add a layer for little*) → static build → S3, fronted by CloudFront with OAC. A CloudFront Function on the default behavior serves `/index.html` for paths without a file extension, so client-side routing works. It is deliberately not distribution-wide 403/404 error responses, which would also rewrite errors from the `/graphql` origin into HTML.

- **Apollo Client**, paired with the Apollo Server choice — normalized cache, and the client most teams actually use. Typed hooks come from **`graphql-codegen`** (`client-preset`, or `typescript-react-apollo` for generated hooks). This is where the GraphQL learning really lands — end-to-end type safety from Postgres column to React prop.
- `react-oidc-context` for Cognito Hosted UI + PKCE.

| Route | Purpose |
|---|---|
| `/` | Profile picker — "Who's reading?" |
| `/p/:profileId` | Shelves: Reading / Want to Read / Read, cover grid, goal ring |
| `/p/:profileId/book/:bookId` | Rating, review, progress, dates, who else in the family read it |
| `/search` | Hardcover search → add to shelf; manual-add fallback |
| `/settings` | Parent-PIN gated: profiles, goals, **Alexa person + device linking**, CSV export |

Built responsive and touch-first — it doubles as a usable page in the Echo Show's browser, which is a decent fallback if the widget spike disappoints.

---

## Build sequence

Ordered so the app is genuinely useful partway through, and the risky parts come after the valuable ones.

1. **Infra skeleton** — CDK stack, DSQL cluster, migration runner, `books.gnlfamily.com` serving a placeholder SPA.
2. **Schema + `core`** — migrations, Kysely types, DSQL connection with the official connector, `withRetry()` OCC wrapper.
3. **Cognito** — user pool, Hosted UI, SPA sign-in, first-run family/profile bootstrap, parent PIN.
4. **GraphQL API** — Pothos + Apollo Server behind CloudFront `/graphql`, codegen wired into the web build.
5. **Hardcover `BookSource`** — search, add to shelf, book caching, manual add.
6. **Shelves** — ratings, reviews, dates, progress, goals in the SPA.
7. **CSV export** — built; a real import was deliberately skipped (see below).
8. **Alexa skill** — account linking, reader resolution (`personId` if present, else ask), the seven intents, on shared devices only.
9. **Widget spike** → only then the real widget.

**The app is worth using after step 7 even if 8 and 9 never happen.** Given five unfamiliar technologies in one project, that ordering is the main defense against stalling at 70%.

---

## Verification

**Local**
```bash
yarn test                     # vitest across all packages
yarn workspace @gnl-books/web dev
yarn workspace @gnl-books/graphql dev   # Apollo standalone + Sandbox
cd infra && npx cdk synth
```

**Database** — connect with `psql` using a DSQL IAM token and confirm migrations applied:
```sql
select * from schema_migrations order by version;
```
Deliberately force a concurrent write conflict to prove `withRetry()` actually handles `40001`/`OC000` — this is the easiest thing to get wrong and the hardest to notice until production.

**Web** — after deploy:
1. `books.gnlfamily.com` redirects to Cognito Hosted UI; sign in; first run creates the family and parent profile and prompts for a PIN.
2. Create a profile for each kid.
3. Search a book one of them has actually read — use a **series** title to confirm series data arrives — add to **Read**, rate 4 stars, write a one-line review.
4. Reload; it persists. Confirm in SQL: `select * from shelf_entries join books using (...) where profile_id = '...'`.
5. Set a yearly goal; confirm the ring counts only `shelf = 'read'` entries with `date_read` in the current year.
6. Open the book from another profile — it should show the first kid's rating.

**CSV — the acceptance test that matters.** Export, then create a throwaway Goodreads account and import the file at `goodreads.com/review/import`. Confirm titles, ratings, shelves, and reviews all land. *Decided 2026-11-09: not doing this up front. The export is unit- and live-tested against the format; if a real import fails later, the export gets adjusted then.*

**Alexa** — the early spike is done (see "Spike results"). One open item remains, then the checks below apply at step 8:

*Resolved:* a child speaking to an adult-profile Dot is refused with the generic message, so voice is adult-only and kids use the web app and the Show 15 touch widget. Not yet confirmed from CloudWatch that no request reaches the Lambda in that case (expected, since Kids mode blocks before the skill is called).

At step 8, on a shared device (kitchen Echo / Show 15):
1. Link the account in the Alexa app (the skill shows in **Skills & Games** with a development badge).
2. *"Alexa, tell Family Library I read thirty pages."* With no recognized speaker, it should ask *"Who's reading?"*. Answer, and confirm a `progress_events` row with `source = 'alexa'` and the **correct `profile_id`**.
3. Say a second sentence in the same session; it should **not** ask again (session attribute cached).
4. Start a new session as a different child; it should ask again and write to the other profile.
5. *"Alexa, ask Family Library what I'm reading"* and *"...how am I doing on my goal?"*
6. If `personId` is working, repeat step 2 and confirm the skill skips the question and resolves the profile from voice alone.
7. Answer *"Who's reading?"* with a name that isn't a profile; it should re-ask, not create or guess.

**Widget** — hello-world renders in the Widget Gallery on the Show 15 before any real widget work begins.

---

## Risks

- **Five unfamiliar technologies at once** (DSQL, Pothos/Apollo, React Router 8, Cognito+OAuth, Alexa/APL). The single biggest risk to the project shipping. Mitigated by the build order: useful app by step 7, voice and widget as additive.
- **Apollo's two entry points** (Lambda vs standalone) can drift. Keeping the schema and all resolver logic behind `schema.ts`, with both entry points as thin wrappers, is the discipline that prevents "works locally, breaks deployed."
- **DSQL optimistic concurrency.** Forgetting retry logic produces rare, confusing failures under concurrent writes. The `withRetry()` wrapper must be the only way `core` opens a transaction.
- **DSQL migration constraints** — one DDL per transaction, DDL separate from DML, `OC001` retries expected. The runner has to be built for this from the start.
- **Voice is limited to shared adult-profile devices.** The spike confirmed a development-stage skill is not invokable from Amazon Kids-mode bedroom Dots. Kids can still use voice on the kitchen Echo and Show 15, but not from their own rooms.
- **Voice is adult-only.** Confirmed: a child's Voice ID triggers Amazon Kids mode, which refused the skill on bedroom Dots and on an adult-profile Dot. This lowers the value of step 8, since voice logging mostly served the kids; keep Alexa optional and last, after the widget spike.
- **The personalization permission is easy to lose.** It lives in the skill manifest (`alexa::person_id:read`) and must be in the checked-in manifest, or an `ask deploy` can silently strip it and `personId` disappears with no error.
- **Never guess the reader.** Writing a kid's progress to the wrong sibling is the one error that would actually upset someone, so an unrecognized speaker always falls through to asking.
- **Widget Data Store API** is the least-documented surface here; the spike exists to find out early.
- **Hardcover PAT expiry** — choose a long expiry and note the date. An expired token breaks search while cached books keep working, which is a confusing failure mode; surface a clear error in the UI.
- **Goodreads could change or drop CSV import.** Low likelihood, but it's the project's load-bearing assumption. A real import has not been tried (skipped by decision, 2026-11-09), so this risk is open until someone needs the export.
- **Cognito refresh-token expiry** on the Alexa link. Set it long (up to 3650 days), or the skill silently stops working months later.
