-- A percentage is a whole number from 0 to 100, here and in progress_events.percent. An entry has
-- either a page or a percentage, never both.
alter table shelf_entries add column if not exists current_percent integer
