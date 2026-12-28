import type { PreSignUpTriggerEvent } from 'aws-lambda';
import { createDb, takeSignUpPlace, type Db } from '@gnl-books/core';

export const HOUR_FULL_MESSAGE = 'Too many people are signing up right now. Please try again in an hour.';
export const UNAVAILABLE_MESSAGE = "We couldn't sign you up just now. Please try again later.";

// Cognito waits 5 seconds, cold start included, so the refusal has to leave well before that.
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
    // Not awaited: a hung connection must not hold the answer back.
    void db?.destroy().catch((error) => console.error('could not close the database connection', error));
  }
}

/** Cognito's pre sign-up step: throwing refuses the sign-up, and Cognito shows the message. */
export async function handler(event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> {
  // Hand-made accounts must work with the database down. External providers pass too: the pool has none.
  if (event.triggerSource !== 'PreSignUp_SignUp') return event;

  let hasPlace: boolean;
  try {
    hasPlace = await takePlaceInTime();
  } catch (error) {
    // The error only: the event holds the person's email.
    console.error('could not count a sign-up', error);
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  if (!hasPlace) throw new Error(HOUR_FULL_MESSAGE);
  return event;
}
