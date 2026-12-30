import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from 'kysely';
import { describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { listCurrentReads } from '../src/shelf';

function recordingDb() {
  const statements: { sql: string; parameters: readonly unknown[] }[] = [];
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: (event) => void statements.push(event.query),
  }) as unknown as Db;
  return { db, statements };
}

describe('listCurrentReads', () => {
  it('asks the database once for the whole family', async () => {
    const { db, statements } = recordingDb();
    await listCurrentReads(db, 'fam-1');
    expect(statements).toHaveLength(1);
  });

  it('asks only for the Reading now books of the family given', async () => {
    const { db, statements } = recordingDb();
    await listCurrentReads(db, 'fam-1');
    expect(statements[0]!.sql).toContain(
      'where "p"."family_id" = $1 and "e"."removed_at" is null and "e"."shelf" = $2',
    );
    expect(statements[0]!.parameters).toEqual(['fam-1', 'currently-reading']);
  });
});
