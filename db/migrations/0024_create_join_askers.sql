-- Every ask writes its person's row first, so asks at the same moment run one after another.
create table if not exists join_askers (
  cognito_sub text primary key,
  turns integer not null
)
