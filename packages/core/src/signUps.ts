import { sql } from 'kysely';
import { withTransaction, type Db } from './db';
import { isRetryable } from './retry';

export const SIGN_UPS_PER_HOUR = 20;

const thisHour = sql<Date>`date_trunc('hour', now() at time zone 'utc') at time zone 'utc'`;

// DSQL may report two first sign-ups of an hour this way instead of as a conflict.
const isDuplicateHour = (error: unknown) => (error as { code?: unknown }).code === '23505';

export async function takeSignUpPlace(db: Db): Promise<boolean> {
  try {
    return await withTransaction(
      db,
      async (trx) => {
        // One statement, so sign-ups that arrive together cannot all see room left.
        const place = await trx
          .insertInto('sign_up_hours')
          .values({ hour: thisHour, taken: 1 })
          .onConflict((oc) =>
            oc
              .column('hour')
              .doUpdateSet((eb) => ({ taken: eb('sign_up_hours.taken', '+', 1) }))
              .where('sign_up_hours.taken', '<', SIGN_UPS_PER_HOUR),
          )
          .returning('taken')
          .executeTakeFirst();

        await trx
          .deleteFrom('sign_up_hours')
          .where('hour', '<', sql<Date>`now() - interval '1 day'`)
          .execute();

        return place !== undefined;
      },
      { alsoRetry: isDuplicateHour },
    );
  } catch (error) {
    if (isRetryable(error) || isDuplicateHour(error)) return false;
    throw error;
  }
}
