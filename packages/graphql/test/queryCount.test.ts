import { graphql } from 'graphql';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from 'kysely';
import { describe, expect, it } from 'vitest';
import type { Db } from '@gnl-books/core';
import type { Context } from '../src/context';
import { schema } from '../src/schema';

const uuid = (kind: number, place: number) => `0000000${kind}-0000-4000-8000-${String(place).padStart(12, '0')}`;

/** A family of `size` readers, each with a goal and one finished book, behind the real core. */
function familyOf(size: number) {
  const queries: CompiledQuery[] = [];
  const readers = Array.from({ length: size }, (_, place) => uuid(1, place));

  const rowsFor = (sql: string): unknown[] => {
    // First, as its family check also reads the entries.
    if (sql.includes('from "reads"')) return [];
    if (sql.includes(' as today')) return [{ today: '2026-06-01' }];
    if (sql.includes('from "reading_goals"')) return readers.map((id) => ({ profile_id: id, target: 10 }));
    if (sql.includes('count(*)')) return readers.map((id) => ({ profile_id: id, n: '1' }));
    if (sql.includes('from "shelf_entries" as "e"')) {
      return readers.map((id, place) => ({ id: uuid(2, place), profile_id: id, shelf: 'read', series_position: null }));
    }
    if (sql.includes('"timezone"')) return [{ timezone: null }];
    if (sql.includes('from "profiles"')) return readers.map((id) => ({ id, name: 'Sam', is_parent: false }));
    return [{ id: 'family-1', name: 'Test' }];
  };

  class RecordingDriver extends DummyDriver {
    override async acquireConnection() {
      return {
        async executeQuery<R>(query: CompiledQuery) {
          queries.push(query);
          return { rows: rowsFor(query.sql) as R[] };
        },
        streamQuery(): never {
          throw new Error('not used');
        },
      };
    }
  }

  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new RecordingDriver(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  }) as Db;

  const ask = async (fields: string) => {
    queries.length = 0;
    const result = await graphql({
      schema,
      source: `{ family { profiles { ${fields} } } }`,
      contextValue: { db, familyId: 'family-1', isParent: false } as Context,
    });
    expect(result.errors).toBeUndefined();
    return { profiles: (result.data as any).family.profiles, queries: [...queries] };
  };

  return ask;
}

describe.each([
  ['the goal for this year', 'goal { booksRead }'],
  ['the goal for a given year', 'goal(year: 2025) { booksRead }'],
  ['the whole shelf', 'shelf { id }'],
  ['one shelf', 'shelf(shelf: READ) { id }'],
])('asking every reader for %s', (_name, field) => {
  it('takes as many queries for 6 readers as for 1', async () => {
    const one = await familyOf(1)(field);
    const six = await familyOf(6)(field);
    expect(six.profiles).toHaveLength(6);
    expect(six.queries).toHaveLength(one.queries.length);
  });

  it('limits every query that reads rows to the caller’s family', async () => {
    const { queries } = await familyOf(6)(field);
    const unscoped = queries.filter((query) => query.sql.includes(' from ') && !query.parameters.includes('family-1'));
    expect(unscoped.map((query) => query.sql)).toEqual([]);
  });
});
