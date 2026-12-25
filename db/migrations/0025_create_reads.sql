-- The entry reference is NO ACTION, not CASCADE: DSQL caps a transaction at
-- 3,000 rows and an entry's reads are unbounded, so app code deletes them first.
-- A read with no date is one the reader remembers without knowing when.
create table if not exists reads (
  id uuid primary key,
  shelf_entry_id uuid not null references shelf_entries (id),
  date_started date,
  date_read date,
  created_at timestamptz not null default now()
)
