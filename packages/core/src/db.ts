import { AuroraDSQLPool } from '@aws/aurora-dsql-node-postgres-connector';
import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import { types, type Client, type PoolClient } from 'pg';
import { withRetry, type RetryOptions } from './retry';
import type { DB } from './schema';

const DATE_OID = 1082;

/**
 * `pg` turns `date` columns into JS Dates in local time, which can land on the
 * previous or next day. Keep them as the plain `YYYY-MM-DD` string instead:
 * the Goodreads CSV needs the exact calendar date.
 */
export const typeParsers = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === DATE_OID
      ? (value: string) => value
      : types.getTypeParser(oid, format as 'text')) as typeof types.getTypeParser,
};

/** The app's typed database handle, so callers needn't depend on kysely directly. */
export type Db = Kysely<DB>;

export interface DbConfig {
  /** DSQL cluster endpoint, e.g. `<id>.dsql.us-west-2.on.aws`. */
  host: string;
  /** Defaults to `admin`, which the connector signs with an admin token. */
  user?: string;
  /** Lambdas run one request at a time, so a small pool is plenty. */
  max?: number;
  connectTimeoutMillis?: number;
  queryTimeoutMillis?: number;
}

/**
 * A Kysely instance over a DSQL pool. Connections are disposable: the connector
 * mints a fresh IAM token for each one, so there is nothing to refresh or keep
 * alive. Typed with the generated schema; pass another type only for code that
 * works on whatever schema exists, like the migration runner.
 */
export function createDb<D = DB>({
  host,
  user = 'admin',
  max = 3,
  connectTimeoutMillis,
  queryTimeoutMillis,
}: DbConfig): Kysely<D> {
  const pool = new AuroraDSQLPool({
    host,
    user,
    max,
    connectionTimeoutMillis: connectTimeoutMillis,
    query_timeout: queryTimeoutMillis,
    idleTimeoutMillis: 60_000,
    types: typeParsers,
    // Retry lives in `withTransaction`, around Kysely's own BEGIN/COMMIT.
    retry: { maxRetries: 0 },
  });
  pool.on('connect', watchForFailure);
  // The client has already reported it, but an unheard pool `error` ends the process.
  pool.on('error', () => {});
  return new Kysely<D>({ dialect: new PostgresDialect({ pool }) });
}

function watchForFailure(client: PoolClient): void {
  let reported = false;
  const report = (error: Error & { code?: string }) => {
    if (reported) return;
    reported = true;
    // Never log the error itself: it can carry the client, whose settings include the database token.
    console.warn('Database connection failed', JSON.stringify({ code: error.code, message: error.message }));
  };
  client.on('error', report);

  // After a FATAL error the server hangs up, but the pool would lend the connection again until `pg` sees that.
  const pgClient = client as unknown as Client;
  pgClient.connection.on('errorMessage', (error: Error & { severity?: string }) => {
    if (error.severity !== 'FATAL') return;
    report(error);
    void pgClient.end();
  });
}

/**
 * The only way `core` opens a transaction. `fn` is re-run from the top on an
 * optimistic-concurrency conflict, so it must be idempotent.
 */
export function withTransaction<DB, T>(
  db: Kysely<DB>,
  fn: (trx: Transaction<DB>) => Promise<T>,
  options?: RetryOptions,
): Promise<T> {
  return withRetry(() => db.transaction().execute(fn), options);
}
