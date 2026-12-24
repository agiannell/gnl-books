import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { loadMigrations, migrate, type Db } from '@gnl-books/core';
import type { DB } from '@gnl-books/core/src/schema';
import { Kysely, PGliteDialect } from 'kysely';

const DATE_TYPE_OID = 1082;
const MIGRATIONS = path.join(__dirname, '..', '..', '..', 'db', 'migrations');

/** An empty library in Postgres inside this process, built by the app's own migrations. Gone when the process ends. */
export async function createDemoDatabase(): Promise<Db> {
  // Dates stay plain strings, as `typeParsers` in core does for the real database.
  const pglite = new PGlite({ parsers: { [DATE_TYPE_OID]: (value: string) => value } });
  const db = new Kysely<DB>({ dialect: new PGliteDialect({ pglite }) });

  const migrations = await loadMigrations(MIGRATIONS);
  // DSQL requires `create index async`; Postgres does not know the word.
  await migrate(db, migrations.map((m) => ({ ...m, sql: m.sql.replace(/\bindex async\b/gi, 'index') })));
  return db;
}
