import { sql } from 'kysely';
import { withTransaction, type Db } from './db';
import { isRetryable } from './retry';

export const SIGN_UPS_PER_HOUR = 20;

// The database's clock, cut to the UTC hour whatever the session's time zone is.
const thisHour = sql<Date>`date_trunc('hour', now() at time zone 'utc') at time zone 'utc'`;

/** Takes one of this hour's places for a new sign-up. `false` if there was none to take. */
export async function takeSignUpPlace(db: Db): Promise<boolean> {
  try {
    return await withTransaction(db, async (trx) => {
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
    });
  } catch (error) {
    // Still conflicting after every retry: too many at once to give this one a place.
    if (isRetryable(error)) return false;
    throw error;
  }
}
