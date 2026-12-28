import path from 'node:path';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { parse } from 'pg-connection-string';
import { loadMigrations, migrate } from '../src/migrate';

const MIGRATIONS = path.join(__dirname, '..', '..', '..', 'db', 'migrations');
const THIS_MACHINE = ['localhost', '127.0.0.1', '::1'];

export function assertOnThisMachine(url: string): void {
  // `pg`'s own parser, because a `?host=` in the query overrides the URL's host.
  const host = parse(url).host ?? '';
  if (!THIS_MACHINE.includes(host)) {
    throw new Error(`LOCAL_PG_URL must be on this machine (${THIS_MACHINE.join(', ')}), not "${host}"`);
  }
}

async function migrateLocal(url: string): Promise<void> {
  assertOnThisMachine(url);
  const migrations = await loadMigrations(MIGRATIONS);
  // DSQL requires `create index async`; Postgres does not know the word.
  const forPostgres = migrations.map((m) => ({ ...m, sql: m.sql.replace(/\bindex async\b/gi, 'index') }));

  const db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url }) }) });
  try {
    await migrate(db, forPostgres, console.log);
  } finally {
    await db.destroy();
  }
}

// Not when a test imports this file.
if (process.argv[1] === __filename) {
  const url = process.env.LOCAL_PG_URL;
  if (!url) throw new Error('Set LOCAL_PG_URL to the local database to migrate');
  void migrateLocal(url);
}
