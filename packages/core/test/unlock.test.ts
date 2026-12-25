import { describe, expect, it } from 'vitest';
import {
  decideUnlock,
  LOCKOUT_DURATIONS_MS,
  LOCKOUT_RESET_MS,
  MAX_PIN_ATTEMPTS,
  type PinState,
} from '../src/unlock';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const now = new Date('2026-11-08T12:00:00Z');
const fresh: PinState = { failedAttempts: 0, lockedUntil: null, lockoutsInARow: 0 };
const inMs = (ms: number) => new Date(now.getTime() + ms);
const oneGuessLeft = (state: Partial<PinState>): PinState => ({
  ...fresh,
  ...state,
  failedAttempts: MAX_PIN_ATTEMPTS - 1,
});

function guessWrong(state: PinState, times: number, at: Date) {
  let step = decideUnlock(state, false, at);
  for (let i = 1; i < times; i++) step = decideUnlock(step.next, false, at);
  return step;
}

describe('decideUnlock', () => {
  it('accepts the right PIN', () => {
    expect(decideUnlock(fresh, true, now)).toEqual({ result: { ok: true }, next: fresh });
  });

  it('clears earlier failures on success', () => {
    const { next } = decideUnlock({ ...fresh, failedAttempts: 3 }, true, now);
    expect(next).toEqual(fresh);
  });

  it('counts a wrong guess and says how many are left', () => {
    expect(decideUnlock(fresh, false, now)).toEqual({
      result: { ok: false, reason: 'wrong', attemptsRemaining: MAX_PIN_ATTEMPTS - 1 },
      next: { ...fresh, failedAttempts: 1 },
    });
  });

  it('counts down one attempt at a time to the lock', () => {
    let state = fresh;
    const remaining: number[] = [];
    for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) {
      const step = decideUnlock(state, false, now);
      if (step.result.ok === false && step.result.reason === 'wrong') remaining.push(step.result.attemptsRemaining);
      state = step.next;
    }
    expect(remaining).toEqual([4, 3, 2, 1]);
  });

  it('locks on the final wrong guess, and starts the count over for when it ends', () => {
    const { result, next } = decideUnlock(oneGuessLeft({}), false, now);
    expect(result).toEqual({ ok: false, reason: 'locked', until: inMs(15 * MINUTE_MS) });
    expect(next).toEqual({ failedAttempts: 0, lockedUntil: inMs(15 * MINUTE_MS), lockoutsInARow: 1 });
  });

  it('allows five guesses, resets after 24 quiet hours, and lists the lockout lengths', () => {
    expect(MAX_PIN_ATTEMPTS).toBe(5);
    expect(LOCKOUT_RESET_MS).toBe(24 * HOUR_MS);
    expect(LOCKOUT_DURATIONS_MS).toEqual([15, 30, 60, 120, 240].map((minutes) => minutes * MINUTE_MS));
  });

  describe('lockouts in a row', () => {
    it.each([
      [1, 30 * MINUTE_MS],
      [2, HOUR_MS],
      [3, 2 * HOUR_MS],
      [4, 4 * HOUR_MS],
      [5, 4 * HOUR_MS],
      [100, 4 * HOUR_MS],
    ])('after %i, locks for %i ms', (earlier, duration) => {
      const { next } = decideUnlock(oneGuessLeft({ lockedUntil: inMs(-1), lockoutsInARow: earlier }), false, now);
      expect(next).toEqual({ failedAttempts: 0, lockedUntil: inMs(duration), lockoutsInARow: earlier + 1 });
    });

    it('still counts a lockout that ended just under 24 hours ago', () => {
      const state = oneGuessLeft({ lockedUntil: inMs(-LOCKOUT_RESET_MS + 1), lockoutsInARow: 3 });
      expect(decideUnlock(state, false, now).next.lockoutsInARow).toBe(4);
    });

    it('starts over once 24 hours have passed since the last lockout ended', () => {
      const state = oneGuessLeft({ lockedUntil: inMs(-LOCKOUT_RESET_MS), lockoutsInARow: 3 });
      expect(decideUnlock(state, false, now).next).toEqual({
        failedAttempts: 0,
        lockedUntil: inMs(15 * MINUTE_MS),
        lockoutsInARow: 1,
      });
    });

    it('starts over after the right PIN', () => {
      const state: PinState = { failedAttempts: 2, lockedUntil: inMs(-1), lockoutsInARow: 3 };
      const unlocked = decideUnlock(state, true, now).next;
      expect(guessWrong(unlocked, MAX_PIN_ATTEMPTS, now).next.lockoutsInARow).toBe(1);
    });

    it('lengthens the second lockout when a single wrong guess came first', () => {
      const first = guessWrong(fresh, MAX_PIN_ATTEMPTS, now).next;
      const afterItEnds = inMs(HOUR_MS);
      const one = decideUnlock(first, false, afterItEnds).next;
      const second = guessWrong(one, MAX_PIN_ATTEMPTS - 1, inMs(2 * HOUR_MS));
      expect(second.result).toEqual({ ok: false, reason: 'locked', until: inMs(2 * HOUR_MS + 30 * MINUTE_MS) });
    });
  });

  describe('while locked', () => {
    const locked: PinState = { failedAttempts: 0, lockedUntil: inMs(60_000), lockoutsInARow: 2 };

    it('refuses even the right PIN', () => {
      expect(decideUnlock(locked, true, now).result).toEqual({ ok: false, reason: 'locked', until: locked.lockedUntil });
    });

    it('does not extend the lock or change any state, however many guesses', () => {
      expect(decideUnlock(locked, false, now).next).toBe(locked);
    });
  });

  describe('after the lock ends', () => {
    const expired: PinState = { failedAttempts: 0, lockedUntil: inMs(-1), lockoutsInARow: 1 };

    it('accepts the right PIN again and clears the lock and the lockout count', () => {
      expect(decideUnlock(expired, true, now)).toEqual({ result: { ok: true }, next: fresh });
    });

    it('treats a wrong guess as the first of a new round, remembering the lockout', () => {
      expect(decideUnlock(expired, false, now)).toEqual({
        result: { ok: false, reason: 'wrong', attemptsRemaining: MAX_PIN_ATTEMPTS - 1 },
        next: { ...expired, failedAttempts: 1 },
      });
    });

    it('treats a lock that ends exactly now as over', () => {
      const edge: PinState = { ...expired, lockedUntil: now };
      expect(decideUnlock(edge, true, now).result).toEqual({ ok: true });
    });
  });
});
