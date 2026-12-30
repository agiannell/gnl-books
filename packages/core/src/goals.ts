import { MAX_GOAL_TARGET, MAX_GOAL_YEAR, MIN_GOAL_YEAR } from '@gnl-books/limits';
import { withTransaction, type Db } from './db';
import { isUuid } from './ids';
import { countReadsFinished } from './reads';
import { getFamilyToday } from './shelf';

export interface ReadingGoal {
  profileId: string;
  year: number;
  target: number;
  booksRead: number;
}

export { MAX_GOAL_TARGET, MAX_GOAL_YEAR, MIN_GOAL_YEAR };

const booksRead = (db: Db, familyId: string, profileIds: string[], year: number) =>
  countReadsFinished(db, familyId, profileIds, `${year}-01-01`, `${year}-12-31`);

async function isInFamily(db: Db, familyId: string, profileId: string): Promise<boolean> {
  if (!isUuid(profileId)) return false;
  const profile = await db
    .selectFrom('profiles')
    .select('id')
    .where('id', '=', profileId)
    .where('family_id', '=', familyId)
    .executeTakeFirst();
  return profile !== undefined;
}

/**
 * Sets the profile's target for a year, replacing any earlier one. Returns
 * undefined when the profile is not in this family. The caller validates the
 * year and target ranges.
 */
export async function setGoal(
  db: Db,
  familyId: string,
  profileId: string,
  year: number,
  target: number,
): Promise<ReadingGoal | undefined> {
  return withTransaction(db, async (trx) => {
    if (!(await isInFamily(trx, familyId, profileId))) return undefined;
    await trx
      .insertInto('reading_goals')
      .values({ profile_id: profileId, year, target })
      .onConflict((oc) => oc.columns(['profile_id', 'year']).doUpdateSet({ target }))
      .execute();
    // Not looked up by id: the database may spell it differently from the client.
    const [count = 0] = (await booksRead(trx, familyId, [profileId], year)).values();
    return { profileId, year, target, booksRead: count };
  });
}

/** Removes the profile's goal for a year. False when there was none, or the profile is not in this family. */
export async function removeGoal(db: Db, familyId: string, profileId: string, year: number): Promise<boolean> {
  return withTransaction(db, async (trx) => {
    if (!(await isInFamily(trx, familyId, profileId))) return false;
    const result = await trx
      .deleteFrom('reading_goals')
      .where('profile_id', '=', profileId)
      .where('year', '=', year)
      .executeTakeFirst();
    return result.numDeletedRows > 0n;
  });
}

/**
 * The profiles' goals for a year (default: the current year in the family's
 * zone). A profile with none set, or not in this family, is left out.
 */
export async function getGoals(
  db: Db,
  familyId: string,
  profileIds: readonly string[],
  year?: number,
): Promise<ReadingGoal[]> {
  const ids = profileIds.filter(isUuid);
  if (ids.length === 0) return [];
  const goalYear = year ?? Number((await getFamilyToday(db, familyId)).slice(0, 4));
  const goals = await db
    .selectFrom('reading_goals as g')
    .innerJoin('profiles as p', 'p.id', 'g.profile_id')
    .select(['g.profile_id', 'g.target'])
    .where('p.family_id', '=', familyId)
    .where('g.profile_id', 'in', ids)
    .where('g.year', '=', goalYear)
    .execute();
  if (goals.length === 0) return [];

  const counts = await booksRead(
    db,
    familyId,
    goals.map((goal) => goal.profile_id),
    goalYear,
  );
  return goals.map(({ profile_id, target }) => ({
    profileId: profile_id,
    year: goalYear,
    target,
    booksRead: counts.get(profile_id) ?? 0,
  }));
}

export async function getGoal(
  db: Db,
  familyId: string,
  profileId: string,
  year?: number,
): Promise<ReadingGoal | undefined> {
  const [goal] = await getGoals(db, familyId, [profileId], year);
  return goal;
}
