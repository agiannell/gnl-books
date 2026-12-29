import { AsyncLocalStorage } from 'node:async_hooks';

export type LogEvent =
  | 'request_failed'
  | 'catalog_failed'
  | 'catalog_malformed'
  | 'db_retry'
  | 'db_retry_exhausted'
  | 'account_email_failed'
  | 'origin_secret_failed'
  | 'removal_cleanup_failed';

export interface ErrorFields {
  name?: string | null;
  code?: string | null;
  message?: string | null;
  stack?: string | null;
}

export interface LogFields {
  error?: ErrorFields;
  attempt?: number;
  catalogId?: number | null;
}

const requests = new AsyncLocalStorage<{ requestId: string; operationName: string | null }>();

export function runAsRequest<T>(requestId: string, run: () => T): T {
  return requests.run({ requestId, operationName: null }, run);
}

const GRAPHQL_NAME = /^[_A-Za-z][_0-9A-Za-z]{0,63}$/;

// The caller chooses the name, and the error alarm counts any line that holds "ERROR".
const isLoggableName = (name: string) => GRAPHQL_NAME.test(name) && !name.includes('ERROR');

export function nameOperation(operationName: string | null | undefined): void {
  const request = requests.getStore();
  if (request) request.operationName = operationName && isLoggableName(operationName) ? operationName : null;
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function errorFields(error: unknown): Required<ErrorFields> {
  const { name, code, message, stack } = Object(error) as Record<string, unknown>;
  // A JSON parse failure quotes the text it could not read, which can be private.
  if (error instanceof SyntaxError || name === 'SyntaxError') {
    return { name: text(name), code: null, message: null, stack: null };
  }
  return { name: text(name), code: text(code), message: text(message), stack: text(stack) };
}

export function writeLog(level: 'error' | 'warn', event: LogEvent, { error, attempt, catalogId }: LogFields): void {
  const request = requests.getStore();
  const line = JSON.stringify({
    level,
    event,
    requestId: request?.requestId ?? null,
    operationName: request?.operationName ?? null,
    attempt,
    catalogId,
    error: error && { name: error.name, code: error.code, message: error.message, stack: error.stack },
  });
  // Not `console`: Lambda puts text in front of its lines, and CloudWatch then does not read them as JSON.
  process.stdout.write(`${line}\n`);
}
