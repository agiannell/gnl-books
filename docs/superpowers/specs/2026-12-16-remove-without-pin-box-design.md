# Remove from shelf without a PIN box on the book page

Approved approach for the P0 "Stop kids locking parents out" (`REVIEW_TODO.md`, review item 2.3).

## Why

Every book page ends with a "Remove from shelf" panel that, while locked, is a parent PIN box. The book page is the screen a child uses most, so the box invites guessing. Five wrong guesses lock the family's PIN for 15 minutes (`core/src/unlock.ts`), which also locks Settings and every other parent action.

How the family uses the app: children on a shared Mac, each in their own macOS account with a signed-in browser; parents on their own phones and at a child's Mac. (There is no shared tablet, whatever older docs say.)

## Goals

- No PIN box on book pages.
- A parent can still remove a book from its page with little effort: unlock in Settings, come back, remove.
- Nothing about removal changes once unlocked (the "are you sure" step, the API's own check).

## Non-goals

- Changing the lockout rules (5 tries, 15 minutes) or adding a second counter.
- Closing the Settings PIN box to guessing; it stays the one place to unlock.
- Fixing the "tablet" wording elsewhere in the repo (a separate cleanup).

## Approaches

- **A. No PIN box on book pages; unlock in Settings (chosen).** While locked, the panel explains that a parent can remove the book after unlocking in Settings, with a same-tab link there. The unlock already lives for the whole tab, so Back finds the real Remove button. No API or database change.
- **B. Keep the box behind a closed "Parent options" toggle.** Smallest change, but children open everything, so it hides the problem instead of removing it.
- **C. A separate, gentler counter for book-page guesses.** Needs a migration and a way to tell where a guess came from, and Settings keeps the full family lock. Dropped.

## Design

- `RemoveFromShelf.tsx`, locked state: no `PinForm`. Text along the lines of "Only a parent can take a book off a shelf. Unlock in Settings, then come back to this page." and a link "Go to Settings" (`/settings`, a router `Link`, so it stays in the tab and keeps the in-memory unlock).
- Unlocked state is unchanged: "Remove from shelf", then the red confirmation, and the question is forgotten when the unlock runs out.
- No "return to the book" after unlocking (my call): on a desktop browser or a phone, Back does it, and the code is not worth it.

## Tests

- Locked book page: no PIN field, the Settings link is there, nothing to remove.
- Full flow through the real routes: follow the link, unlock in Settings, go back, and the Remove button is there.
- Existing removal tests that entered the PIN on the book page start unlocked instead.
- Mutation-check the new behavior.

## Left to the builder

Exact copy, and whether the panel keeps its heading while locked.
