-- The read's id is the entry's, so this conflicts with the API writing the same read at once.
-- The limit keeps it under DSQL's 3,000 rows a transaction; the app counts any entry left out.
insert into reads (id, shelf_entry_id, date_started, date_read)
select e.id, e.id, e.date_started, e.date_read
from shelf_entries e
where e.shelf = 'read' and not exists (select 1 from reads r where r.shelf_entry_id = e.id)
limit 2500
on conflict do nothing
