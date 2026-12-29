import { describe, expect, it } from 'vitest';
import { PIN_PATTERN as CORE_PIN_PATTERN } from '../../core/src/pin';
import * as limits from '../src/index';

describe('limits', () => {
  it('have the agreed values', () => {
    expect({ ...limits }).toEqual({
      MAX_NAME_CHARACTERS: 60,
      MAX_EMOJI_CHARACTERS: 8,
      MAX_EMAIL_CHARACTERS: 254,
      MAX_SEARCH_CHARACTERS: 200,
      MAX_REVIEW_CHARACTERS: 5000,
      MAX_TITLE_CHARACTERS: 300,
      MAX_SUBTITLE_CHARACTERS: 300,
      MAX_AUTHOR_CHARACTERS: 200,
      MAX_AUTHORS: 10,
      MAX_PUBLISHER_CHARACTERS: 200,
      MAX_DESCRIPTION_CHARACTERS: 5000,
      MIN_RELEASE_YEAR: 1000,
      MAX_RELEASE_YEAR: 2100,
      MIN_DATE_YEAR: 1000,
      MIN_RATING: 1,
      MAX_RATING: 5,
      MAX_PERCENT: 100,
      MAX_PAGE: 100_000,
      MAX_READS: 100,
      MIN_GOAL_YEAR: 2000,
      MAX_GOAL_YEAR: 2100,
      MAX_GOAL_TARGET: 1000,
      MIN_PIN_DIGITS: 4,
      MAX_PIN_DIGITS: 8,
      PIN_PATTERN: /^\d{4,8}$/,
    });
  });

  it('accept the same PINs as core', () => {
    expect(limits.PIN_PATTERN.source).toBe(CORE_PIN_PATTERN.source);
    expect(limits.PIN_PATTERN.flags).toBe(CORE_PIN_PATTERN.flags);
  });
});
