-- `read_count` defaulted to 1, so books never read were exported as read once.
update shelf_entries
set read_count = 0
where id in (
  select e.id
  from shelf_entries e
  where e.shelf <> 'read' and e.read_count <> 0
    and not exists (select 1 from reads r where r.shelf_entry_id = e.id)
  limit 2500
)
