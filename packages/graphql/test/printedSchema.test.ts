import { printSchema } from 'graphql';
import { expect, it } from 'vitest';
import { schema } from '../src/schema';

it('matches the schema saved in schema.graphql (update it with `yarn update:schema`)', async () => {
  await expect(`${printSchema(schema)}\n`).toMatchFileSnapshot('../schema.graphql');
});
