-- How many places each clock hour (UTC) has given out to new sign-ups.
create table if not exists sign_up_hours (
  hour timestamptz primary key,
  taken integer not null
)
