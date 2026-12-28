import { sql, type Kysely } from 'kysely';
import { withTransaction } from './db';

// Lambdas connect as limited database roles instead of `admin`: they can read
// and write rows but cannot change the schema, create roles, or map IAM roles.
// This is not a numbered migration because the IAM mapping needs the Lambda's
// role ARN, which only exists at deploy time. Like a migration, every step is
// one statement in its own transaction (DSQL allows one DDL statement per
// transaction) and is safe to repeat.

export interface AppRoleConfig {
  /** The database role the Lambda connects as, e.g. `gnl_books_app`. */
  role: string;
  /** The IAM role the Lambda runs as; it is mapped to `role`. */
  roleArn: string;
}

const ROLE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const ROLE_ARN = /^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/;

/** What a `create role` collision reports in Postgres: `duplicate_object`. */
const DUPLICATE_OBJECT = '42710';

/** Never granted: the migration ledger belongs to the runner, not the API. */
const LEDGER_TABLE = 'schema_migrations';

const ROW_ACCESS = 'select, insert, update, delete';

const SIGN_UP_TABLE = 'sign_up_hours';

type Log = (message: string) => void;

const runStatement = (db: Kysely<any>, statement: string) =>
  withTransaction(db, (trx) => sql.raw(statement).execute(trx));

/**
 * Creates the role and maps the Lambda's IAM role to it, and only it.
 *
 * Both values end up in SQL text (`aws iam grant` takes no parameters), so they
 * are checked against strict patterns first.
 */
async function createMappedRole(
  db: Kysely<any>,
  { role, roleArn }: AppRoleConfig,
  log: Log,
  iamRoleName: string,
): Promise<void> {
  if (!ROLE_NAME.test(role)) throw new Error(`"${role}" is not a valid database role name`);
  if (!ROLE_ARN.test(roleArn)) throw new Error(`The ARN for ${role} must look like arn:aws:iam::<account>:role/<name>`);

  const run = (statement: string) => runStatement(db, statement);

  try {
    await run(`create role ${role} with login`);
    log(`created database role ${role}`);
  } catch (error) {
    if ((error as { code?: string }).code !== DUPLICATE_OBJECT) throw error;
  }

  // A replaced Lambda role has a new ARN. The old one must lose access, so the
  // role ends up mapped to exactly one IAM role.
  const { rows } = await withTransaction(db, (trx) =>
    sql<{ arn: string }>`select arn from sys.iam_pg_role_mappings where pg_role_name = ${role}`.execute(trx),
  );
  const mapped = rows.map((r) => r.arn);
  for (const arn of mapped.filter((a) => a !== roleArn)) {
    await run(`aws iam revoke ${role} from '${arn.replaceAll("'", "''")}'`);
    log(`unmapped a stale IAM role from ${role}`);
  }
  if (!mapped.includes(roleArn)) {
    await run(`aws iam grant ${role} to '${roleArn}'`);
    log(`mapped ${iamRoleName} to ${role}`);
  }
}

/** The API's role: row access to every table, present and future. Safe to run on every deploy. */
export async function provisionAppRole(
  // Like the migration runner, it works on whatever schema exists.
  db: Kysely<any>,
  config: AppRoleConfig,
  log: Log = () => {},
): Promise<void> {
  await createMappedRole(db, config, log, "the API's IAM role");

  const { role } = config;
  await runStatement(db, `alter default privileges in schema public grant ${ROW_ACCESS} on tables to ${role}`);
  await runStatement(db, `grant ${ROW_ACCESS} on all tables in schema public to ${role}`);
  // After the blanket grant, which covers it.
  await runStatement(db, `revoke all on table ${LEDGER_TABLE} from ${role}`);
}

/** The sign-up function's role: row access to its own table and nothing else. */
export async function provisionSignUpRole(db: Kysely<any>, config: AppRoleConfig, log: Log = () => {}): Promise<void> {
  await createMappedRole(db, config, log, "the sign-up function's IAM role");

  const { role } = config;
  await runStatement(db, `alter default privileges in schema public revoke ${ROW_ACCESS} on tables from ${role}`);
  await runStatement(db, `revoke all on all tables in schema public from ${role}`);
  await runStatement(db, `grant ${ROW_ACCESS} on table ${SIGN_UP_TABLE} to ${role}`);
}
