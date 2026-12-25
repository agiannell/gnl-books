-- Apart from join_requests, whose row goes as soon as the person asks again.
create table if not exists join_attempts (
  id uuid primary key,
  cognito_sub text not null,
  family_id uuid references families (id) on delete cascade,
  created_at timestamptz not null default now(),
  denied_at timestamptz
)
