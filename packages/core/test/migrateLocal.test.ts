import { describe, expect, it } from 'vitest';
import { assertOnThisMachine } from '../scripts/migrateLocal';

describe('assertOnThisMachine', () => {
  it.each([
    'postgres://postgres@localhost:5432/postgres',
    'postgres://postgres@127.0.0.1:54329/gnlcheck',
    'postgres://postgres@[::1]/postgres',
  ])('accepts %s', (url) => {
    expect(() => assertOnThisMachine(url)).not.toThrow();
  });

  it.each([
    'postgres://admin@abc.dsql.us-west-2.on.aws:5432/postgres',
    'postgres://postgres@127.0.0.1.example.com/postgres',
    'postgres://postgres@localhost/postgres?host=db.example.com',
    'postgres:///postgres',
    'gnlcheck',
  ])('refuses %s', (url) => {
    expect(() => assertOnThisMachine(url)).toThrow(/this machine/);
  });
});
