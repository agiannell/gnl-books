import SchemaBuilder from '@pothos/core';
import ComplexityPlugin from '@pothos/plugin-complexity';
import ScopeAuthPlugin from '@pothos/plugin-scope-auth';
import { GraphQLError } from 'graphql';
import type { Context } from '../context';

// What one request may ask for. Sign-up is open, so these keep a single request from fanning out into
// many Hardcover calls, PIN checks or join requests. The web app's own requests stay under half of each
// (test/limits.test.ts), and EXPENSIVE fields cost enough that only two fit.
export const QUERY_LIMITS = { complexity: 500, depth: 10, breadth: 100 };
export const EXPENSIVE = 200;

export const builder = new SchemaBuilder<{
  Context: Context;
  AuthScopes: { inFamily: boolean; noFamily: boolean; isParent: boolean };
  // The type-level half of the two options below; Pothos needs both.
  DefaultFieldNullability: false;
  DefaultInputFieldRequiredness: true;
}>({
  plugins: [ComplexityPlugin, ScopeAuthPlugin],
  complexity: {
    limit: QUERY_LIMITS,
    complexityError: () =>
      new GraphQLError('This request asks for too much at once', { extensions: { code: 'QUERY_TOO_COMPLEX' } }),
  },
  // Pothos fields are nullable by default; PLAN.md's schema is non-null, so
  // nullability is something a field opts into (`nullable: true`).
  defaultFieldNullability: false,
  defaultInputFieldRequiredness: true,
  scopeAuth: {
    authScopes: async (context) => ({
      inFamily: context.familyId !== null,
      noFamily: context.familyId === null,
      isParent: context.isParent,
    }),
    // Without this a refused field is reported as INTERNAL_SERVER_ERROR, which
    // a client cannot tell apart from the server breaking.
    unauthorizedError: () => new GraphQLError('Not authorized', { extensions: { code: 'FORBIDDEN' } }),
  },
});

// Each subject adds its own fields to these.
builder.queryType({});
builder.mutationType({});
