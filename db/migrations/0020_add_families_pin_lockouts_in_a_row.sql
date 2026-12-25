-- Parent-PIN lockouts since the last success or quiet spell. Nullable, and null means none.
alter table families add column if not exists pin_lockouts_in_a_row integer
