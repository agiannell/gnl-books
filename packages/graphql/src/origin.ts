import { createHash, timingSafeEqual } from 'node:crypto';
import {
  GetSecretValueCommand,
  ResourceNotFoundException,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { errorFields, writeLog } from '@gnl-books/core';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2, Context, Handler } from 'aws-lambda';

export const REFRESH_INTERVAL_MS = 60_000;
export const READ_TIMEOUT_MS = 3_000;

type ReadSecrets = (abortSignal: AbortSignal) => Promise<string[]>;
type IsFromSite = (header: string | undefined) => Promise<boolean>;

export function originSecretReader(secretId: string): ReadSecrets {
  const client = new SecretsManagerClient({});

  const valueAt = async (stage: string, abortSignal: AbortSignal) => {
    const command = new GetSecretValueCommand({ SecretId: secretId, VersionStage: stage });
    const { SecretString } = await client.send(command, { abortSignal });
    if (!SecretString) throw new Error('The origin secret is empty');
    return SecretString;
  };

  return async (abortSignal) => {
    const previous = valueAt('AWSPREVIOUS', abortSignal).catch((error) => {
      if (error instanceof ResourceNotFoundException) return undefined;
      throw error;
    });
    const values = await Promise.all([valueAt('AWSCURRENT', abortSignal), previous]);
    return values.filter((value) => value !== undefined);
  };
}

function readWithTimeout(readSecrets: ReadSecrets): Promise<string[]> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`The origin secret was not read within ${READ_TIMEOUT_MS} ms`));
    }, READ_TIMEOUT_MS);
    readSecrets(controller.signal)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

const digest = (value: string) => createHash('sha256').update(value).digest();

function matchesAny(header: string, secrets: string[]): boolean {
  const sent = digest(header);
  return secrets.map((secret) => timingSafeEqual(digest(secret), sent)).includes(true);
}

export function createOriginCheck(readSecrets: ReadSecrets): IsFromSite {
  let secrets: string[] | undefined;
  let reading: Promise<string[]> | undefined;
  let lastReadStartedAt = 0;

  function sharedRead(): Promise<string[]> {
    if (reading) return reading;
    lastReadStartedAt = Date.now();
    reading = readWithTimeout(readSecrets)
      .then((values) => (secrets = values))
      .catch((error) => {
        // With nothing read before, the error fails the request and the runtime logs it.
        if (secrets) writeLog('error', 'origin_secret_failed', { error: errorFields(error) });
        throw error;
      })
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }

  return async (header) => {
    if (!header) return false;
    if (!secrets) return matchesAny(header, await sharedRead());
    if (matchesAny(header, secrets)) return true;
    if (!reading && Date.now() - lastReadStartedAt < REFRESH_INTERVAL_MS) return false;

    const known = secrets;
    // `sharedRead` has logged the failure.
    return matchesAny(header, await sharedRead().catch(() => known));
  };
}

const REFUSAL: APIGatewayProxyStructuredResultV2 = {
  statusCode: 403,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  body: 'Forbidden',
};

export function onlyFromSite(
  isFromSite: IsFromSite,
  next: Handler<APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2>,
) {
  return async (event: APIGatewayProxyEventV2, context: Context) => {
    if (!(await isFromSite(event.headers['x-origin-verify']))) return REFUSAL;
    // The Node 24 runtime allows no callback parameter, and Apollo's handler never calls the one it declares.
    return next(event, context, () => {});
  };
}
