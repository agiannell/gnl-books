-- Null means the book is on the shelf; a time means it was removed then and can still be put back.
alter table shelf_entries add column if not exists removed_at timestamptz
