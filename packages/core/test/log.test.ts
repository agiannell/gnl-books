import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { errorFields, nameOperation, runAsRequest, writeLog } from '../src/log';
import { captureOutput } from './capturedOutput';

// What the "API errors logged" alarm counts (infra/lib/gnl-books-stack.ts).
const ALARM_TERMS = ['ERROR', '"level":"error"'];

let output: ReturnType<typeof captureOutput>;
beforeEach(() => {
  output = captureOutput();
});
afterEach(() => output.restore());

const named = (operationName: string) =>
  runAsRequest('request-1', () => {
    nameOperation(operationName);
    writeLog('warn', 'db_retry', { attempt: 1 });
    return output.lines()[0]!.operationName;
  });

describe('writeLog', () => {
  it('writes one line of JSON, even for a message with line breaks', () => {
    writeLog('error', 'request_failed', { error: errorFields(new Error('first\nsecond')) });
    expect(output.text().match(/\n/g)).toHaveLength(1);
    expect(output.lines()[0]).toMatchObject({ error: { message: 'first\nsecond' } });
  });

  it('has a null request id and operation name outside a request', () => {
    writeLog('warn', 'db_retry', { attempt: 1 });
    expect(output.lines()).toEqual([
      { level: 'warn', event: 'db_retry', requestId: null, operationName: null, attempt: 1 },
    ]);
  });

  it('writes only the error fields it names', () => {
    const error = { name: 'n', code: 'c', message: 'm', stack: 's', detail: 'secret-detail' };
    writeLog('error', 'request_failed', { error });
    expect(output.lines()[0]!.error).toEqual({ name: 'n', code: 'c', message: 'm', stack: 's' });
  });

  it('puts what the alarm counts on an error line', () => {
    writeLog('error', 'request_failed', {});
    expect(ALARM_TERMS.some((term) => output.text().includes(term))).toBe(true);
  });

  it('puts nothing the alarm counts on a warning line, whatever the caller named the operation', () => {
    runAsRequest('request-1', () => {
      nameOperation('ERROR');
      writeLog('warn', 'db_retry', { attempt: 1, error: { code: 'OC000' } });
    });
    for (const term of ALARM_TERMS) expect(output.text()).not.toContain(term);
  });
});

describe('the operation name', () => {
  it('is kept when it is a GraphQL name', () => {
    expect(named('Shelf_2')).toBe('Shelf_2');
  });

  it.each([
    ['has spaces', 'my secret words'],
    ['has punctuation', 'kid@example.test'],
    ['starts with a digit', '4821'],
    ['is too long', 'a'.repeat(65)],
  ])('is null when it %s', (_why, name) => {
    expect(named(name)).toBeNull();
  });
});

describe('errorFields', () => {
  it('leaves out a database error’s detail, where, parameters and cause', () => {
    const error = Object.assign(new Error('duplicate key', { cause: new Error('secret-cause') }), {
      code: '23505',
      detail: 'secret-detail',
      where: 'secret-where',
      parameters: ['secret-parameter'],
    });
    expect(errorFields(error)).toEqual({ name: 'Error', code: '23505', message: 'duplicate key', stack: error.stack });
  });

  it('gives only the name of a JSON parse failure, which quotes the text', () => {
    let failure: unknown;
    try {
      JSON.parse('kid@example.test');
    } catch (error) {
      failure = error;
    }
    expect((failure as Error).message).toContain('kid@exampl');
    expect(errorFields(failure)).toEqual({ name: 'SyntaxError', code: null, message: null, stack: null });
  });

  it('knows a parse failure by its name, when it is not an instance of this SyntaxError', () => {
    const copy = { name: 'SyntaxError', message: 'kid@example.test', stack: 'kid@example.test' };
    expect(errorFields(copy)).toEqual({ name: 'SyntaxError', code: null, message: null, stack: null });
  });

  it.each([undefined, null, 'text', 42])('gives nulls for %j, which is not an error', (value) => {
    expect(errorFields(value)).toEqual({ name: null, code: null, message: null, stack: null });
  });
});
