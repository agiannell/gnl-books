// Bundled into the web app, so constants only and no imports.

export const MAX_NAME_CHARACTERS = 60;
export const MAX_EMOJI_CHARACTERS = 8;
export const MAX_EMAIL_CHARACTERS = 254;
export const MAX_SEARCH_CHARACTERS = 200;
export const MAX_REVIEW_CHARACTERS = 5000;

export const MAX_TITLE_CHARACTERS = 300;
export const MAX_SUBTITLE_CHARACTERS = 300;
export const MAX_AUTHOR_CHARACTERS = 200;
export const MAX_AUTHORS = 10;
export const MAX_PUBLISHER_CHARACTERS = 200;
export const MAX_DESCRIPTION_CHARACTERS = 5000;
export const MIN_RELEASE_YEAR = 1000;
export const MAX_RELEASE_YEAR = 2100;

export const MIN_DATE_YEAR = 1000;
export const MIN_RATING = 1;
export const MAX_RATING = 5;
export const MAX_PERCENT = 100;
/** A typo past this would overflow the integer column. */
export const MAX_PAGE = 100_000;
/** More than anyone reads one book; it keeps a runaway client from filling the table. */
export const MAX_READS = 100;

export const MIN_GOAL_YEAR = 2000;
export const MAX_GOAL_YEAR = 2100;
export const MAX_GOAL_TARGET = 1000;

export const MIN_PIN_DIGITS = 4;
export const MAX_PIN_DIGITS = 8;
export const PIN_PATTERN = new RegExp(`^\\d{${MIN_PIN_DIGITS},${MAX_PIN_DIGITS}}$`);
