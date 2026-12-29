import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { complexityFromQuery } from '@pothos/plugin-complexity';
import { graphql, parse, print, type OperationDefinitionNode } from 'graphql';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@gnl-books/core';

const { attemptParentUnlock } = vi.hoisted(() => ({ attemptParentUnlock: vi.fn() }));
vi.mock('@gnl-books/core', async () => {
  const actual = await vi.importActual<typeof import('@gnl-books/core')>('@gnl-books/core');
  return { ...actual, attemptParentUnlock, cacheHardcoverBook: vi.fn() };
});

import { createServer } from '../src/app';
import type { Context } from '../src/context';
import { QUERY_LIMITS, schema } from '../src/schema';

const books = { name: 'hardcover' as const, search: vi.fn(), getById: vi.fn() };
const context = (): Context =>
  ({
    db: {} as Db,
    cognitoSub: 'sub-123',
    verifiedEmail: async () => null,
    familyId: 'fam-1',
    isParent: true,
    parentUnlockStartedAt: null,
    parentTokens: { issue: vi.fn(), verify: vi.fn() },
    books,
  }) as Context;
const run = (source: string) => graphql({ schema, source, contextValue: context() });
const codes = (result: Awaited<ReturnType<typeof run>>) => result.errors?.map((error) => error.extensions.code);

beforeEach(() => {
  books.search.mockReset().mockResolvedValue([]);
  books.getById.mockReset().mockResolvedValue(null);
  attemptParentUnlock.mockReset().mockResolvedValue({ ok: false, reason: 'wrong', attemptsRemaining: 4 });
});

// Every operation the web app sends, read from its source so this package does not import web code.
// The queries splice in plain string constants from the same file (`${ENTRY_FIELDS}`), so those are
// substituted first.
const webSource = readFileSync(join(__dirname, '../../web/src/queries.ts'), 'utf8');
const constants = new Map([...webSource.matchAll(/^const (\w+) = `([^`]*)`;/gm)].map(([, name, text]) => [name!, text!]));
const webOperations = [...webSource.matchAll(/gql`([\s\S]*?)`/g)].map(([, body]) =>
  parse(
    body!.replace(/\$\{(\w+)\}/g, (_, name: string) => {
      const text = constants.get(name);
      if (text === undefined) throw new Error(`A web query uses \${${name}}, which this test cannot resolve`);
      return text;
    }),
  ),
);

// The cost is worked out with the variables coerced, so each required one needs a value of its type.
const SAMPLE_VALUES: Record<string, unknown> = {
  ID: 'id-1',
  String: 'text',
  Int: 1,
  Float: 1,
  Boolean: true,
  Shelf: 'TO_READ',
  SeenReadInput: { id: 'id-1' },
  SeenDatesInput: {},
  MoveStateInput: { shelf: 'READ', reads: [] },
  CreateProfileInput: { name: 'Sam' },
  ManualBookInput: { title: 'A Book', authors: ['Ann Lee'] },
};
const sampleVariables = (operation: OperationDefinitionNode) =>
  Object.fromEntries(
    (operation.variableDefinitions ?? []).map((definition) => {
      const typeName = print(definition.type).replace(/[[\]!]/g, '');
      if (!(typeName in SAMPLE_VALUES)) throw new Error(`No sample value for ${typeName}; add one`);
      return [definition.variable.name.value, SAMPLE_VALUES[typeName]];
    }),
  );

describe('the web app’s own requests', () => {
  it('finds them', () => {
    expect(webOperations.length).toBeGreaterThan(25);
  });

  it.each(webOperations.map((doc) => [(doc.definitions[0] as OperationDefinitionNode).name?.value, doc] as const))(
    '%s stays within half of every limit',
    (name, doc) => {
      const operation = doc.definitions[0] as OperationDefinitionNode;
      const cost = complexityFromQuery(doc, { schema, ctx: context(), variables: sampleVariables(operation) });
      expect(cost.depth).toBeLessThanOrEqual(QUERY_LIMITS.depth / 2);
      expect(cost.breadth).toBeLessThanOrEqual(QUERY_LIMITS.breadth / 2);
      expect(cost.complexity, `${name} costs ${cost.complexity}`).toBeLessThanOrEqual(QUERY_LIMITS.complexity / 2);
    },
  );
});

// The book page finds its entry in the whole shelf, so showing one book's reads asks for them all.
it('has room for the reads on the book page’s query', () => {
  const bookPage = webOperations.find((doc) => (doc.definitions[0] as OperationDefinitionNode).name?.value === 'BookPage')!;
  expect(print(bookPage)).toContain('reads {');
  const cost = complexityFromQuery(bookPage, { schema, ctx: context(), variables: { id: 'id-1' } });
  expect(cost.breadth).toBeLessThanOrEqual(QUERY_LIMITS.breadth / 2);
  expect(cost.complexity).toBeLessThanOrEqual(QUERY_LIMITS.complexity / 2);
});

const aliased = (count: number, field: string) =>
  Array.from({ length: count }, (_, i) => `a${i}: ${field}`).join('\n');

describe('expensive fields', () => {
  it('allows two book searches in one request', async () => {
    const result = await run(`{ ${aliased(2, 'searchBooks(query: "dog") { title }')} }`);
    expect(result.errors).toBeUndefined();
    expect(books.search).toHaveBeenCalledTimes(2);
  });

  it('refuses three book searches in one request, without asking the catalog', async () => {
    const result = await run(`{ ${aliased(3, 'searchBooks(query: "dog") { title }')} }`);
    expect(codes(result)).toContain('QUERY_TOO_COMPLEX');
    expect(result.errors?.[0]?.message).toBe('This request asks for too much at once');
    expect(books.search).not.toHaveBeenCalled();
  });

  it('refuses three book imports in one request, without asking the catalog', async () => {
    const result = await run(`mutation { ${aliased(3, 'importBook(sourceId: "1") { id }')} }`);
    expect(codes(result)).toContain('QUERY_TOO_COMPLEX');
    expect(books.getById).not.toHaveBeenCalled();
  });

  it('refuses three PIN checks in one request, without checking any', async () => {
    const result = await run(`mutation { ${aliased(3, 'unlockParent(pin: "1234") { token }')} }`);
    expect(codes(result)).toContain('QUERY_TOO_COMPLEX');
    expect(attemptParentUnlock).not.toHaveBeenCalled();
  });
});

describe('shape limits', () => {
  it('refuses a request asking for more fields than the limit', async () => {
    const result = await run(`{ ${aliased(QUERY_LIMITS.breadth, 'me { familyId }')} }`);
    expect(codes(result)).toContain('QUERY_TOO_COMPLEX');
  });

  // The schema has no cycles, so no request can nest past its longest path; the depth limit is there
  // for the day a cycle (say, a book's readers) is added.
  it('lets the deepest path the schema has through', () => {
    const cost = complexityFromQuery('{ family { profiles { shelf { book { title } } } } }', { schema, ctx: context() });
    expect(cost.depth).toBeLessThanOrEqual(QUERY_LIMITS.depth);
  });
});

describe('introspection, through the real server', () => {
  const server = createServer();
  const send = async (query: string) => {
    const response = await server.executeOperation({ query }, { contextValue: context() });
    if (response.body.kind !== 'single') throw new Error('expected a single result');
    return response.body.singleResult;
  };

  it('is refused', async () => {
    expect((await send('{ __schema { types { name } } }')).errors?.[0]?.message).toMatch(/introspection/i);
    expect((await send('{ __type(name: "Book") { name } }')).errors).toBeDefined();
  });

  it('still answers __typename', async () => {
    const result = await send('{ me { __typename familyId } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ me: { __typename: 'Account', familyId: 'fam-1' } });
  });
});
