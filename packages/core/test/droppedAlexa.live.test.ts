import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db';
import { endpoint, localUrl, openLiveDatabase } from './liveDatabase';

describe.skipIf(!endpoint && !localUrl)('the migrated database (live)', () => {
  let db: Db;

  beforeAll(() => {
    db = openLiveDatabase(1);
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('has no Alexa device table', async () => {
    const { rows } = await sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name = 'alexa_devices'`.execute(db);
    expect(rows).toEqual([]);
  });

  it('has no Alexa person on a profile', async () => {
    const { rows } = await sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'profiles' and column_name = 'alexa_person_id'`.execute(db);
    expect(rows).toEqual([]);
  });
});
