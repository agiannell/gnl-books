import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookSourceError, runAsRequest, type Db } from '@gnl-books/core';
import { captureOutput } from '../../core/test/capturedOutput';

const core = vi.hoisted(() => ({
  findFamilyIdForAccount: vi.fn(),
  backfillAccountEmail: vi.fn(),
  getFamily: vi.fn(),
  listProfiles: vi.fn(),
  getGoals: vi.fn(),
  bootstrapFamily: vi.fn(),
}));
vi.mock('@gnl-books/core', async () => ({
  ...(await vi.importActual<typeof import('@gnl-books/core')>('@gnl-books/core')),
  ...core,
}));

import { createServer, giveRequestsIds } from '../src/app';
import { buildContext } from '../src/context';
import { createParentTokens } from '../src/parentToken';

const server = createServer();
const search = vi.fn();
const parentTokens = createParentTokens('s'.repeat(48));

async function send(body: object, { headers = {} }: { headers?: Record<string, string> } = {}) {
  const res = await server.executeHTTPGraphQLRequest({
    httpGraphQLRequest: {
      method: 'POST',
      headers: new Map(Object.entries({ 'content-type': 'application/json', ...headers })) as never,
      search: '',
      body,
    },
    context: () =>
      buildContext({
        db: {} as Db,
        verifier: { verify: async () => ({ sub: 'sub-123' }) },
        emails: { verifiedEmail: async () => null },
        parentTokens,
        books: { name: 'hardcover', search, getById: vi.fn() },
        authorization: headers.authorization ?? 'Bearer secret-access-token',
        parentToken: headers['x-parent-token'],
      }),
  });
  return res.body.kind === 'complete' ? JSON.parse(res.body.string) : undefined;
}

const sendAs = (requestId: string, body: object) => runAsRequest(requestId, () => send(body));

const FAMILY_NAME = 'query FamilyName { family { name } }';
const databaseError = () => Object.assign(new Error('relation "families" does not exist'), { code: '42P01' });

let output: ReturnType<typeof captureOutput>;

beforeAll(() => server.start());
afterAll(() => server.stop());

beforeEach(() => {
  vi.resetAllMocks();
  core.findFamilyIdForAccount.mockResolvedValue('family-1');
  output = captureOutput();
});
afterEach(() => output.restore());

describe('an unexpected failure', () => {
  it('writes one line with the request, the operation and the error', async () => {
    const error = databaseError();
    core.getFamily.mockRejectedValue(error);
    await sendAs('request-1', { query: FAMILY_NAME });
    expect(output.lines()).toEqual([
      {
        level: 'error',
        event: 'request_failed',
        requestId: 'request-1',
        operationName: 'FamilyName',
        error: { name: 'Error', code: '42P01', message: error.message, stack: error.stack },
      },
    ]);
  });

  it('gives the caller the same answer as before, with no detail', async () => {
    core.getFamily.mockRejectedValue(databaseError());
    const response = await send({ query: FAMILY_NAME });
    expect(response.errors).toEqual([
      {
        message: 'Internal server error',
        locations: expect.any(Array),
        path: ['family'],
        extensions: { code: 'INTERNAL_SERVER_ERROR' },
      },
    ]);
  });

  it('has a null operation name when the operation has none', async () => {
    core.getFamily.mockRejectedValue(databaseError());
    await sendAs('request-1', { query: '{ family { name } }' });
    expect(output.lines()).toMatchObject([{ operationName: null }]);
  });

  it('is logged once when it happens while the context is built', async () => {
    core.findFamilyIdForAccount.mockRejectedValue(databaseError());
    await sendAs('request-1', { query: FAMILY_NAME });
    expect(output.lines()).toMatchObject([
      { event: 'request_failed', requestId: 'request-1', operationName: null, error: { code: '42P01' } },
    ]);
  });

  it('is logged once for each field that reports it', async () => {
    core.getFamily.mockResolvedValue({ id: 'family-1', name: 'x' });
    core.listProfiles.mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]);
    core.getGoals.mockRejectedValue(databaseError());
    const response = await send({ query: '{ family { profiles { goal { target } } } }' });
    expect(core.getGoals).toHaveBeenCalledTimes(1);
    expect(response.errors).toHaveLength(3);
    expect(output.lines()).toHaveLength(3);
  });

  it('writes nothing private from the error, the headers or the variables', async () => {
    const error = Object.assign(
      new Error('duplicate key value violates a unique constraint', { cause: new Error('secret-cause') }),
      {
        code: '23505',
        detail: 'Key (email)=(secret-detail@example.test) already exists.',
        where: 'secret-where',
        hint: 'secret-hint',
        parameters: ['secret-parameter'],
        query: 'secret-query',
      },
    );
    core.findFamilyIdForAccount.mockResolvedValue(undefined);
    core.bootstrapFamily.mockRejectedValue(error);
    await send(
      {
        query:
          'mutation Create($name: String!, $pin: String!) { createFamily(familyName: $name, parentName: $name, pin: $pin) { id } }',
        variables: { name: 'secret-name', pin: '48214821' },
      },
      { headers: { authorization: 'Bearer secret-access-token', 'x-parent-token': 'secret-parent-token' } },
    );
    expect(output.lines()).toHaveLength(1);
    expect(output.text()).not.toMatch(/secret|48214821/);
  });
});

describe('a failure on purpose', () => {
  it.each([
    ['a coded error', { query: FAMILY_NAME }],
    ['a parse error', { query: '{ family {' }],
    ['a validation error', { query: '{ nothing }' }],
    [
      'a variable of the wrong type',
      { query: 'mutation ($pin: String!) { unlockParent(pin: $pin) { token } }', variables: { pin: 4821 } },
    ],
    ['an unknown operation name', { query: FAMILY_NAME, operationName: 'Other' }],
  ])('logs nothing for %s', async (_name, body) => {
    core.getFamily.mockResolvedValue(undefined);
    const response = await send(body);
    expect(response.errors).toHaveLength(1);
    expect(output.text()).toBe('');
  });
});

describe('a failed catalog call', () => {
  it('logs the catalog’s error code, and neither its message, its cause nor the search', async () => {
    search.mockRejectedValue(new BookSourceError('timeout', 'secret-message', { cause: new Error('secret-cause') }));
    await sendAs('request-1', { query: 'query Search { searchBooks(query: "secret-search") { title } }' });
    expect(output.lines()).toEqual([
      {
        level: 'error',
        event: 'catalog_failed',
        requestId: 'request-1',
        operationName: 'Search',
        error: { code: 'timeout' },
      },
    ]);
  });
});

describe('the request id', () => {
  it('is never another request’s when two run at once', async () => {
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    core.getFamily.mockImplementationOnce(async () => {
      await firstHeld;
      throw databaseError();
    });
    core.getFamily.mockRejectedValue(databaseError());

    const first = sendAs('request-1', { query: 'query First { family { name } }' });
    await vi.waitFor(() => expect(core.getFamily).toHaveBeenCalledTimes(1));
    await sendAs('request-2', { query: 'query Second { family { name } }' });
    releaseFirst();
    await first;

    expect(output.lines()).toMatchObject([
      { requestId: 'request-2', operationName: 'Second' },
      { requestId: 'request-1', operationName: 'First' },
    ]);
  });

  it('is made up for each request by a local server', async () => {
    const local = createServer();
    giveRequestsIds(local);
    await local.start();
    const post = () =>
      local.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'POST',
          headers: new Map([['content-type', 'application/json']]) as never,
          search: '',
          body: { query: FAMILY_NAME },
        },
        context: async () => {
          throw new Error('no database');
        },
      });
    await post();
    await post();
    await local.stop();

    const [first, second] = output.lines().map((line) => line.requestId);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });
});
