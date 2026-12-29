import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { createDb, takeSignUpPlace, type Db } from '@gnl-books/core';
import { FAILED_LOG_LINE, HOUR_FULL_LOG_LINE } from './preSignUpLogLines';

export const HOUR_FULL_MESSAGE = 'Too many people are signing up right now. Please try again in an hour.';
export const UNAVAILABLE_MESSAGE = "We couldn't sign you up just now. Please try again later.";

// Cognito waits 5 seconds, cold start included.
const DEADLINE_MS = 2500;
const CONNECT_TIMEOUT_MS = 1500;
const QUERY_TIMEOUT_MS = 1000;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function within<T>(milliseconds: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer within ${milliseconds} ms`)), milliseconds);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// A connection per sign-up: one kept across a freeze can be dead, which would refuse somebody for nothing.
async function takePlaceInTime(): Promise<boolean> {
  let db: Db | undefined;
  try {
    db = createDb({
      host: required('DSQL_ENDPOINT'),
      user: required('DSQL_USER'),
      max: 1,
      connectTimeoutMillis: CONNECT_TIMEOUT_MS,
      queryTimeoutMillis: QUERY_TIMEOUT_MS,
    });
    return await within(DEADLINE_MS, takeSignUpPlace(db));
  } finally {
    void db?.destroy().catch((error) => console.error('could not close the database connection', error));
  }
}

export async function handler(event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> {
  // External providers pass because the pool has none: decide again before adding one.
  if (event.triggerSource !== 'PreSignUp_SignUp') return event;

  let hasPlace: boolean;
  try {
    hasPlace = await takePlaceInTime();
  } catch (error) {
    console.error(FAILED_LOG_LINE, error);
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  if (!hasPlace) {
    console.warn(HOUR_FULL_LOG_LINE);
    throw new Error(HOUR_FULL_MESSAGE);
  }
  return event;
}
