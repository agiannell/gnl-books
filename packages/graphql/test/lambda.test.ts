import { GetSecretValueCommand, ResourceNotFoundException } from '@aws-sdk/client-secrets-manager';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureOutput } from '../../core/test/capturedOutput';

const { send, buildContext } = vi.hoisted(() => ({ send: vi.fn(), buildContext: vi.fn() }));

vi.mock('@aws-sdk/client-secrets-manager', async (importActual) => ({
  ...(await importActual<typeof import('@aws-sdk/client-secrets-manager')>()),
  SecretsManagerClient: class {
    send = send;
  },
}));

// The token check and every database read happen in here.
vi.mock('../src/context', async (importActual) => {
  const actual = await importActual<typeof import('../src/context')>();
  return { buildContext: buildContext.mockImplementation(actual.buildContext) };
});

const notFound = () => new ResourceNotFoundException({ message: 'no such version', $metadata: {} });

function secretVersions(versions: Record<string, string>) {
  send.mockImplementation(async (command: GetSecretValueCommand) => {
    const value = versions[command.input.VersionStage!];
    if (value === undefined) throw notFound();
    return { SecretString: value };
  });
}

function postEvent(headers: Record<string, string>): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'POST /graphql',
    rawPath: '/graphql',
    rawQueryString: '',
    headers: { 'content-type': 'application/json', ...headers },
    requestContext: { http: { method: 'POST', path: '/graphql' } } as APIGatewayProxyEventV2['requestContext'],
    body: JSON.stringify({ query: '{ __typename }' }),
    isBase64Encoded: false,
  };
}

async function post(headers: Record<string, string>) {
  const { handler } = await import('../src/lambda.js');
  return handler(postEvent(headers), {} as Context);
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('DSQL_ENDPOINT', 'cluster.dsql.us-west-2.on.aws');
  vi.stubEnv('USER_POOL_ID', 'us-west-2_abc123');
  vi.stubEnv('USER_POOL_WEB_CLIENT_ID', 'web-client');
  vi.stubEnv('CDK_SECRET_ARN', 'cdk-secret');
  vi.stubEnv('ORIGIN_SECRET_ARN', 'origin-secret');
  secretVersions({ AWSCURRENT: 'current-value', AWSPREVIOUS: 'previous-value' });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('the Lambda handler', () => {
  it.each(['current-value', 'previous-value'])('passes a request with %s on to Apollo', async (value) => {
    const response = await post({ 'x-origin-verify': value });
    // 401: it got as far as the token check, and this request has no token.
    expect(response).toMatchObject({ statusCode: 401 });
    expect(buildContext).toHaveBeenCalledTimes(1);
  });

  it('logs with the id of the invocation', async () => {
    const output = captureOutput();
    buildContext.mockRejectedValueOnce(new Error('no database'));
    const { handler } = await import('../src/lambda.js');
    await handler(postEvent({ 'x-origin-verify': 'current-value' }), { awsRequestId: 'aws-request-1' } as Context);
    expect(output.lines()).toMatchObject([{ event: 'request_failed', requestId: 'aws-request-1' }]);
    output.restore();
  });

  it.each<[string, Record<string, string>]>([
    ['no header', {}],
    ['an empty header', { 'x-origin-verify': '' }],
    ['a wrong header', { 'x-origin-verify': 'wrong-value' }],
  ])('refuses a request with %s before the token check or the database', async (_name, headers) => {
    await expect(post({ authorization: 'Bearer token', ...headers })).resolves.toEqual({
      statusCode: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      body: 'Forbidden',
    });
    expect(buildContext).not.toHaveBeenCalled();
  });

  it('reads both versions of the secret it is told about', async () => {
    await post({ 'x-origin-verify': 'current-value' });
    expect(send.mock.calls.map(([command]) => command.input)).toEqual(
      expect.arrayContaining([
        { SecretId: 'origin-secret', VersionStage: 'AWSCURRENT' },
        { SecretId: 'origin-secret', VersionStage: 'AWSPREVIOUS' },
      ]),
    );
  });

  it('works when the secret has no previous value', async () => {
    secretVersions({ AWSCURRENT: 'current-value' });
    await expect(post({ 'x-origin-verify': 'current-value' })).resolves.toMatchObject({ statusCode: 401 });
  });

  it.each<[string, () => void]>([
    ['cannot be read', () => send.mockRejectedValue(new Error('denied'))],
    ['does not exist', () => secretVersions({})],
    ['is empty', () => secretVersions({ AWSCURRENT: '' })],
    [
      'has a previous value that cannot be read',
      () =>
        send.mockImplementation(async (command: GetSecretValueCommand) => {
          if (command.input.VersionStage === 'AWSPREVIOUS') throw new Error('denied');
          return { SecretString: 'current-value' };
        }),
    ],
  ])('fails the invocation, without reaching Apollo, when the secret %s', async (_name, arrange) => {
    arrange();
    await expect(post({ 'x-origin-verify': 'current-value' })).rejects.toThrow();
    expect(buildContext).not.toHaveBeenCalled();
  });

  it('does not start without the name of the secret', async () => {
    vi.stubEnv('ORIGIN_SECRET_ARN', '');
    await expect(import('../src/lambda.js')).rejects.toThrow('ORIGIN_SECRET_ARN is not set');
  });
});
