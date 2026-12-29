// All API logic lives in `schema/` and `batches.ts`. `lambda.ts` and `dev.ts` only wire it up.

// Importing a part is what registers its types and fields, so every part with fields is listed here.
import './schema/books';
import './schema/family';
import './schema/goals';
import './schema/joining';
import './schema/shelf';
import './schema/unlocking';
import { builder } from './schema/builder';

export { QUERY_LIMITS } from './schema/builder';
export const schema = builder.toSchema();
