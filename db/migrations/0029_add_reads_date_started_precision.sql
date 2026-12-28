-- A precision is 'year', 'month' or 'day', and says how much of its date is known: for a year or a
-- month the date column holds its first day. Null means 'day', so dates already saved don't change.
-- The same holds for every *_precision column. DSQL's ADD COLUMN allows no CHECK or DEFAULT, so
-- the app checks precisions and percentages.
alter table reads add column if not exists date_started_precision text
