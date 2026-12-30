import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { createDemoDatabase } from '../src/database';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('the migrated database', () => {
  it('refuses to delete a shelf entry that still has a read', async () => {
    const db = await createDemoDatabase();
    await sql`insert into families (id, name, parent_pin_hash) values (${id(1)}, 'Family', 'hash')`.execute(db);
    await sql`insert into profiles (id, family_id, name) values (${id(2)}, ${id(1)}, 'Reader')`.execute(db);
    await sql`insert into books (id, source, title) values (${id(3)}, 'manual', 'Book')`.execute(db);
    await sql`insert into shelf_entries (id, profile_id, book_id, shelf) values (${id(4)}, ${id(2)}, ${id(3)}, 'read')`.execute(
      db,
    );
    await sql`insert into reads (id, shelf_entry_id) values (${id(5)}, ${id(4)})`.execute(db);

    await expect(sql`delete from shelf_entries where id = ${id(4)}`.execute(db)).rejects.toThrow(/foreign key/);
  });
});
