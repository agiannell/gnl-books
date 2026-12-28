create table if not exists sign_up_hours (
  hour timestamptz primary key,
  taken integer not null
)
