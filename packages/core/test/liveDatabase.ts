import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { createDb, typeParsers, type Db } from '../src/db';
import type { DB } from '../src/schema';

// A live test runs only when a database is named: DSQL_ENDPOINT (with AWS credentials and
// AWS_REGION) for the cluster, or LOCAL_PG_URL for a throwaway local Postgres with the migrations.
export const endpoint = process.env.DSQL_ENDPOINT;
export const localUrl = process.env.LOCAL_PG_URL;

export function openLiveDatabase(max: number): Db {
  if (!localUrl) return createDb({ host: endpoint!, max });
  // Like DSQL, repeatable read fails the second of two concurrent writes with 40001.
  const options = '-c default_transaction_isolation=repeatable\\ read';
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: new Pool({ connectionString: localUrl, max, options, types: typeParsers }) }),
  });
}
