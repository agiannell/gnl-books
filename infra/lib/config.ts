// Plain values only: the web app's dev server imports this file too.

// The region and zone are also written in .github/workflows, and the zone in infra/diff.
export const REGION = 'us-west-2';
export const ZONE_NAME = 'gnlfamily.com';
export const SITE_DOMAIN = 'books.gnlfamily.com';
export const AUTH_DOMAIN_PREFIX = 'gnl-books';
export const SIGN_IN_DOMAIN = 'books-auth.gnlfamily.com';

// Shared resources, published by aws-foundation, which must be deployed before this stack.
export const CERTIFICATE_PARAMETER = '/foundation/certificate/gnlfamily-wildcard';

// The stack-owned secret; the API reads PARENT_TOKEN_KEY out of its JSON.
export const CDK_SECRET_NAME = 'gnl-books/cdk';
export const PARENT_TOKEN_KEY = 'parentTokenKey';
// The API reads this header by the same name.
export const ORIGIN_SECRET_HEADER = 'X-Origin-Verify';
// Created by hand, never by this stack; the API reads `hardcoverApiKey` from it.
export const APP_SECRET_NAME = 'gnl-books/app';

// The limited database role the API connects as. The migration runner creates
// it and maps the API's IAM role to it; the API is told its name in DSQL_USER.
export const APP_DB_ROLE = 'gnl_books_app';
export const SIGN_UP_DB_ROLE = 'gnl_books_sign_up';

// The Cognito app client lists http://localhost on this port as a callback.
export const LOCAL_DEV_PORT = 5173;

export const MIGRATION_TIMEOUT_MINUTES = 5;
export const MIGRATION_MEMORY_MB = 256;
export const API_TIMEOUT_SECONDS = 15;
export const API_MEMORY_MB = 512;
// Cognito gives up on the sign-up trigger after 5 seconds.
export const SIGN_UP_TIMEOUT_SECONDS = 4;
// The memory is for a quicker cold start.
export const SIGN_UP_MEMORY_MB = 512;

export const API_RATE_LIMIT_PER_SECOND = 10;
export const API_BURST_LIMIT = 20;

// Long, so a child's computer stays signed in.
export const REFRESH_TOKEN_DAYS = 365;
export const HSTS_DAYS = 365;
export const ASSET_CACHE_DAYS = 365;

// HANDOFF.md's restore runbook names the vault.
export const BACKUP_VAULT_NAME = 'gnl-books';
// 09:00 UTC is between midnight and 5am across the continental US.
export const BACKUP_HOUR_UTC = 9;
export const BACKUP_RETENTION_DAYS = 35;

// Must be a period CloudWatch Logs offers, or the type check fails.
export const LOG_RETENTION_DAYS = 90;

export const API_ERROR_LINE_LIMIT = 5;
export const API_FUNCTION_ERROR_LIMIT = 3;
export const API_SERVER_ERROR_LIMIT = 5;
export const API_THROTTLE_LIMIT = 1;
export const API_REFUSED_LIMIT = 100;
export const API_SLOW_LATENCY_SECONDS = 8;
export const API_SLOW_PERIODS = 2;
// CloudWatch's own low-sample setting would need 100 calls a period for p90, more than a family makes.
export const API_SLOW_MINIMUM_CALLS = 10;
export const MIGRATION_ERROR_LIMIT = 1;
export const SIGN_UP_FAILURE_LIMIT = 1;
export const SIGN_UP_CAP_LIMIT = 1;

export const DIFF_ROLE_NAME = 'gnl-books-infra-diff';
// GitHub adds the owner and repository IDs to this repository's subject.
export const DIFF_ROLE_SUBJECT = 'repo:agiannell@75139702/gnl-books@1444770046:pull_request';
