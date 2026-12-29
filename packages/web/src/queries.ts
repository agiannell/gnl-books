import { gql } from '@apollo/client';

export const ME = gql`
  query Me {
    me {
      familyId
    }
  }
`;

// Every query for the family asks for its id: with it Apollo stores the family as one object and
// merges what each query reads. Without it, a query that skips `name` replaces the whole object
// and the other queries lose theirs.
export const FAMILY = gql`
  query Family {
    family {
      id
      name
      profiles {
        id
        name
        emoji
        color
      }
    }
  }
`;

// The profiles ask for all that `FAMILY` does, so a new reader never leaves that query half cached.
export const CURRENT_READS = gql`
  query CurrentReads {
    family {
      id
      profiles {
        id
        name
        emoji
        color
      }
      currentReads {
        profileId
        book {
          id
          title
          authors
          coverUrl
        }
      }
    }
  }
`;

export const PROFILE = gql`
  query ProfilePage($id: ID!) {
    family {
      id
      today
    }
    profile(id: $id) {
      id
      name
      emoji
      color
      goal {
        year
        target
        booksRead
      }
      shelf {
        id
        shelf
        rating
        dateAdded
        dateRead
        readCount
        currentPage
        currentPercent
        book {
          id
          title
          authors
          pages
          coverUrl
          seriesName
          seriesPosition
        }
      }
    }
  }
`;

export const LAST_YEAR_GOAL = gql`
  query LastYearGoal($id: ID!, $year: Int!) {
    profile(id: $id) {
      id
      goal(year: $year) {
        year
        target
        booksRead
      }
    }
  }
`;

// The fields of a shelf entry that the book page edits. Every edit returns these, and since
// Apollo stores an entry by its id, the page and the shelves both update from the reply.
// `readCount` is only the shelves', so the edits add it.
const ENTRY_FIELDS = `
  id
  shelf
  rating
  review
  dateStarted
  dateRead
  currentPage
  currentPercent
  reads {
    id
    dateStarted
    dateRead
  }
`;

export const BOOK_PAGE = gql`
  query BookPage($id: ID!, $bookId: ID!) {
    profile(id: $id) {
      id
      name
      entry(bookId: $bookId) {
        ${ENTRY_FIELDS}
        book {
          id
          sourceId
          title
          subtitle
          authors
          pages
          releaseYear
          coverUrl
          seriesName
          seriesPosition
          description
        }
      }
    }
  }
`;

// So that undoing a move puts back what was there then, not what the page last saw.
export const ENTRY_BEFORE_MOVE = gql`
  query EntryBeforeMove($id: ID!, $bookId: ID!) {
    profile(id: $id) {
      id
      entry(bookId: $bookId) {
        id
        shelf
        dateStarted
        dateRead
        currentPage
        currentPercent
        reads {
          id
          dateStarted
          dateRead
        }
      }
    }
  }
`;

export const UNDO_MOVE = gql`
  mutation UndoMove($shelfEntryId: ID!, $before: MoveStateInput!, $after: MoveStateInput!) {
    undoMove(shelfEntryId: $shelfEntryId, before: $before, after: $after) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const READING_PROGRESS = gql`
  query ReadingProgress($shelfEntryId: ID!) {
    readingProgress(shelfEntryId: $shelfEntryId) {
      day
      page
      percent
    }
  }
`;

export const EDIT_BOOK_PAGE = gql`
  query EditBookPage($id: ID!, $bookId: ID!) {
    profile(id: $id) {
      id
      name
      entry(bookId: $bookId) {
        id
        book {
          id
          sourceId
          title
          subtitle
          authors
          pages
          releaseYear
          publisher
          description
        }
      }
    }
  }
`;

// The reply updates the book wherever it is cached, so every reader's shelf shows the new details.
export const EDIT_MANUAL_BOOK = gql`
  mutation EditManualBook($bookId: ID!, $input: ManualBookInput!) {
    editManualBook(bookId: $bookId, input: $input) {
      id
      title
      subtitle
      authors
      pages
      releaseYear
      publisher
      description
    }
  }
`;

export const RATE_BOOK = gql`
  mutation RateBook($shelfEntryId: ID!, $rating: Int) {
    rateBook(shelfEntryId: $shelfEntryId, rating: $rating) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const REVIEW_BOOK = gql`
  mutation ReviewBook($shelfEntryId: ID!, $review: String!) {
    reviewBook(shelfEntryId: $shelfEntryId, review: $review) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const LOG_PROGRESS = gql`
  mutation LogProgress($shelfEntryId: ID!, $page: Int, $percent: Float) {
    logProgress(shelfEntryId: $shelfEntryId, page: $page, percent: $percent, source: WEB) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const FINISH_BOOK = gql`
  mutation FinishBook($shelfEntryId: ID!, $dateRead: String) {
    finishBook(shelfEntryId: $shelfEntryId, dateRead: $dateRead) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const SET_READING_DATES = gql`
  mutation SetReadingDates($shelfEntryId: ID!, $dateStarted: String, $dateRead: String) {
    setReadingDates(shelfEntryId: $shelfEntryId, dateStarted: $dateStarted, dateRead: $dateRead) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const READ_AGAIN = gql`
  mutation ReadAgain($shelfEntryId: ID!) {
    readAgain(shelfEntryId: $shelfEntryId) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const STOP_READING_AGAIN = gql`
  mutation StopReadingAgain($shelfEntryId: ID!) {
    stopReadingAgain(shelfEntryId: $shelfEntryId) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const ADD_READ = gql`
  mutation AddRead($shelfEntryId: ID!, $dateRead: String) {
    addRead(shelfEntryId: $shelfEntryId, dateRead: $dateRead) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const SET_READ_DATES = gql`
  mutation SetReadDates($readId: ID!, $dateStarted: String, $dateRead: String) {
    setReadDates(readId: $readId, dateStarted: $dateStarted, dateRead: $dateRead) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const REMOVE_READ = gql`
  mutation RemoveRead($readId: ID!, $seenDates: SeenDatesInput) {
    removeRead(readId: $readId, seenDates: $seenDates) {
      readCount
      ${ENTRY_FIELDS}
    }
  }
`;

export const SETTINGS_PROFILES = gql`
  query SettingsProfiles {
    family {
      id
      name
      profiles {
        id
        name
        emoji
        color
        isParent
      }
    }
  }
`;

export const SETTINGS_ADULTS = gql`
  query SettingsAdults {
    family {
      id
      adults {
        id
        email
        isYou
      }
    }
  }
`;

export const REMOVE_ADULT = gql`
  mutation RemoveAdult($accountId: ID!) {
    removeAdult(accountId: $accountId)
  }
`;

export const SETTINGS_GOALS = gql`
  query SettingsGoals($year: Int) {
    family {
      id
      today
      profiles {
        id
        name
        goal(year: $year) {
          year
          target
          booksRead
        }
      }
    }
  }
`;

export const SET_GOAL = gql`
  mutation SetGoal($profileId: ID!, $year: Int!, $target: Int!) {
    setGoal(profileId: $profileId, year: $year, target: $target) {
      year
      target
      booksRead
    }
  }
`;

export const REMOVE_GOAL = gql`
  mutation RemoveGoal($profileId: ID!, $year: Int!) {
    removeGoal(profileId: $profileId, year: $year)
  }
`;

// A mutation, not a query: it is parent-only and the answer is a whole file, which has no place in the cache.
export const EXPORT_GOODREADS_CSV = gql`
  mutation ExportGoodreadsCsv($profileId: ID!) {
    exportGoodreadsCsv(profileId: $profileId)
  }
`;

export const SETTINGS_TIMEZONE = gql`
  query SettingsTimezone {
    family {
      id
      timezone
    }
  }
`;

export const SET_TIMEZONE = gql`
  mutation SetTimezone($timezone: String!) {
    setTimezone(timezone: $timezone) {
      id
      timezone
    }
  }
`;

export const CREATE_PROFILE = gql`
  mutation CreateProfile($input: CreateProfileInput!) {
    createProfile(input: $input) {
      id
    }
  }
`;

export const DELETE_PROFILE = gql`
  mutation DeleteProfile($profileId: ID!) {
    deleteProfile(profileId: $profileId)
  }
`;

export const UPDATE_PROFILE_LOOK = gql`
  mutation UpdateProfileLook($profileId: ID!, $emoji: String, $color: String) {
    updateProfileLook(profileId: $profileId, emoji: $emoji, color: $color) {
      id
      emoji
      color
    }
  }
`;

export const EDIT_PROFILE = gql`
  mutation EditProfile($profileId: ID!, $name: String!, $isParent: Boolean!) {
    editProfile(profileId: $profileId, name: $name, isParent: $isParent) {
      id
      name
      isParent
    }
  }
`;

// The token these return goes in the `X-Parent-Token` header; it is never stored (see parentSession.ts).
export const UNLOCK_PARENT = gql`
  mutation UnlockParent($pin: String!) {
    unlockParent(pin: $pin) {
      token
      expiresAt
    }
  }
`;

export const RENEW_PARENT_UNLOCK = gql`
  mutation RenewParentUnlock {
    renewParentUnlock {
      token
      expiresAt
    }
  }
`;

export const CREATE_FAMILY = gql`
  mutation CreateFamily($familyName: String!, $parentName: String!, $pin: String!) {
    createFamily(familyName: $familyName, parentName: $parentName, pin: $pin) {
      id
    }
  }
`;

// A signed-in user with no family asks to join the one of the parent with this email. The API answers
// the same whether or not the email belongs to a family, so the page cannot say which it was.
export const REQUEST_TO_JOIN = gql`
  mutation RequestToJoin($parentEmail: String!) {
    requestToJoin(parentEmail: $parentEmail)
  }
`;

// `me` comes along so that one answer tells approved, declined and waiting apart.
export const JOIN_REQUEST_STATUS = gql`
  query JoinRequestStatus {
    joinRequestExpiresAt
    joinRequestDenied
    me {
      familyId
    }
  }
`;

export interface JoinRequestStatusData {
  joinRequestExpiresAt: string | null;
  joinRequestDenied: boolean;
  me: MeData['me'];
}

export const JOIN_REQUEST_COUNT = gql`
  query JoinRequestCount {
    family {
      id
      joinRequestCount
    }
  }
`;

export interface JoinRequestCountData {
  family: { id: string; joinRequestCount: number };
}

// Parent-only: the open requests to join this family.
export const SETTINGS_JOIN_REQUESTS = gql`
  query SettingsJoinRequests {
    family {
      id
      joinRequests {
        id
        email
        requestedAt
        expiresAt
      }
    }
  }
`;

// Parent-only: approving lets the person in as an adult of the family; denying deletes the request.
export const APPROVE_JOIN_REQUEST = gql`
  mutation ApproveJoinRequest($requestId: ID!) {
    approveJoinRequest(requestId: $requestId)
  }
`;

export const DENY_JOIN_REQUEST = gql`
  mutation DenyJoinRequest($requestId: ID!) {
    denyJoinRequest(requestId: $requestId)
  }
`;

// Parent-only: the API refuses it without the unlock token. Takes the book off one reader's shelf, with
// its rating, review and reading history; the book stays in the library for everyone else.
export const REMOVE_FROM_SHELF = gql`
  mutation RemoveFromShelf($shelfEntryId: ID!) {
    removeFromShelf(shelfEntryId: $shelfEntryId)
  }
`;

export const UNDO_REMOVAL = gql`
  mutation UndoRemoval($profileId: ID!, $bookId: ID!, $shelfEntryId: ID!) {
    undoRemoval(profileId: $profileId, bookId: $bookId, shelfEntryId: $shelfEntryId) {
      id
      shelf
    }
  }
`;

export const SEARCH_BOOKS = gql`
  query SearchBooks($query: String!) {
    searchBooks(query: $query) {
      sourceId
      title
      authors
      pages
      releaseYear
      coverUrl
      seriesName
      seriesPosition
    }
  }
`;

// Search hits are matched to the reader's shelf by catalog id, since a hit has no id of ours yet.
export const SEARCH_SHELF = gql`
  query SearchShelf($id: ID!) {
    profile(id: $id) {
      id
      name
      shelf {
        id
        shelf
        dateRead
        readCount
        reads {
          id
          dateStarted
          dateRead
        }
        book {
          id
          sourceId
        }
      }
    }
  }
`;

// A search hit becomes one of our books only when it is imported; shelves refer to our id.
export const IMPORT_BOOK = gql`
  mutation ImportBook($sourceId: String!) {
    importBook(sourceId: $sourceId) {
      id
    }
  }
`;

// A book the catalog lacks, typed in by hand. It has no catalog id and is shelved by the id returned here.
export const ADD_MANUAL_BOOK = gql`
  mutation AddManualBook($input: ManualBookInput!) {
    addManualBook(input: $input) {
      id
    }
  }
`;

export const ADD_TO_SHELF = gql`
  mutation AddToShelf(
    $profileId: ID!
    $bookId: ID!
    $shelf: Shelf!
    $dateRead: String
    $dateUnknown: Boolean
    $seenRead: SeenReadInput
  ) {
    addToShelf(
      profileId: $profileId
      bookId: $bookId
      shelf: $shelf
      dateRead: $dateRead
      dateUnknown: $dateUnknown
      seenRead: $seenRead
    ) {
      readCount
      ${ENTRY_FIELDS}
      # The entry can be new to the cached shelf, so this needs all that any reader of a shelf asks for.
      dateAdded
      book {
        id
        sourceId
        title
        subtitle
        authors
        pages
        releaseYear
        coverUrl
        seriesName
        seriesPosition
        description
      }
    }
  }
`;

// The shelf comes newest first.
export const NEXT_BOOKS = gql`
  query NextBooks($id: ID!) {
    profile(id: $id) {
      id
      shelf(shelf: TO_READ) {
        id
        book {
          id
          title
        }
      }
    }
  }
`;

export interface NextBooksData {
  profile: { id: string; shelf: { id: string; book: { id: string; title: string } }[] } | null;
}

// Apart from the goal, so that a goal that cannot be read does not take the day with it.
export const FINISH_DAY = gql`
  query FinishDay($profileId: ID!) {
    family {
      id
      today
    }
    profile(id: $profileId) {
      id
      color
    }
  }
`;

export const FINISH_GOAL = gql`
  query FinishGoal($profileId: ID!) {
    profile(id: $profileId) {
      id
      goal {
        year
        target
        booksRead
      }
    }
  }
`;

export interface FinishDayData {
  family: { id: string; today: string };
  profile: { id: string; color: string | null } | null;
}

export interface FinishGoalData {
  profile: { id: string; goal: GoalSummary | null } | null;
}

export interface MeData {
  me: { familyId: string | null };
}

/** A reader, as the picker and the profile page show them. */
export interface ProfileSummary {
  id: string;
  name: string;
  emoji: string | null;
  /** `#rrggbb`; the API only accepts that shape, so it is safe in a style. */
  color: string | null;
}

export interface SettingsProfile extends ProfileSummary {
  isParent: boolean;
}

export interface SettingsProfilesData {
  family: { name: string; profiles: SettingsProfile[] };
}

export interface Adult {
  id: string;
  email: string | null;
  isYou: boolean;
}

export interface SettingsAdultsData {
  family: { id: string; adults: Adult[] };
}

export interface SettingsGoalsData {
  family: { today: string; profiles: { id: string; name: string; goal: GoalSummary | null }[] };
}

export interface LastYearGoalData {
  profile: { id: string; goal: GoalSummary | null } | null;
}

export interface SettingsTimezoneData {
  family: { id: string; timezone: string };
}

export interface SettingsJoinRequestsData {
  family: { id: string; joinRequests: { id: string; email: string; requestedAt: string; expiresAt: string }[] };
}

export interface FamilyData {
  family: { name: string; profiles: ProfileSummary[] };
}

export interface CurrentRead {
  profileId: string;
  book: { id: string; title: string; authors: string[]; coverUrl: string | null };
}

export interface CurrentReadsData {
  family: { id: string; profiles: ProfileSummary[]; currentReads: CurrentRead[] };
}

export type ShelfName = 'TO_READ' | 'CURRENTLY_READING' | 'READ';

/** One book on a reader's shelf, as the shelves list it. */
export interface ShelfItem {
  id: string;
  shelf: ShelfName;
  rating: number | null;
  dateAdded: string;
  /** `YYYY`, `YYYY-MM` or `YYYY-MM-DD`, as is every start and finish date. */
  dateRead: string | null;
  readCount: number;
  currentPage: number | null;
  currentPercent: number | null;
  book: {
    id: string;
    title: string;
    authors: string[];
    pages: number | null;
    /** An https address on Hardcover's host, or null. */
    coverUrl: string | null;
    seriesName: string | null;
    seriesPosition: number | null;
  };
}

export interface Read {
  id: string;
  dateStarted: string | null;
  dateRead: string | null;
}

export interface MoveState {
  shelf: ShelfName;
  dateStarted: string | null;
  dateRead: string | null;
  currentPage: number | null;
  currentPercent: number | null;
  reads: Read[];
}

export interface EntryBeforeMoveData {
  profile: { id: string; entry: (MoveState & { id: string }) | null } | null;
}

/** One entry on the book page: what can be edited, and the book it is about. */
export interface BookPageEntry {
  id: string;
  shelf: ShelfName;
  rating: number | null;
  review: string | null;
  dateStarted: string | null;
  dateRead: string | null;
  reads: Read[];
  currentPage: number | null;
  currentPercent: number | null;
  book: {
    id: string;
    /** Null for a book entered by hand. */
    sourceId: string | null;
    title: string;
    subtitle: string | null;
    authors: string[];
    pages: number | null;
    releaseYear: number | null;
    coverUrl: string | null;
    seriesName: string | null;
    seriesPosition: number | null;
    description: string | null;
  };
}

export interface BookPageData {
  profile: { id: string; name: string; entry: BookPageEntry | null } | null;
}

export interface ReadingProgressData {
  readingProgress: { day: string; page: number | null; percent: number | null }[];
}

export type EditableBook = Omit<BookPageEntry['book'], 'coverUrl' | 'seriesName' | 'seriesPosition'> & {
  publisher: string | null;
};

export interface EditBookPageData {
  profile: { id: string; name: string; entry: { id: string; book: EditableBook } | null } | null;
}

/** A catalog hit from the search. `sourceId` is the catalog's id, not ours. */
export interface SearchHit {
  sourceId: string | null;
  title: string;
  authors: string[];
  pages: number | null;
  releaseYear: number | null;
  coverUrl: string | null;
  seriesName: string | null;
  seriesPosition: number | null;
}

export interface SearchShelfData {
  profile: {
    id: string;
    name: string;
    shelf: {
      id: string;
      shelf: ShelfName;
      dateRead: string | null;
      readCount: number;
      reads: Read[];
      book: { id: string; sourceId: string | null };
    }[];
  } | null;
}

export interface GoalSummary {
  year: number;
  target: number;
  /** Books finished that year. */
  booksRead: number;
}

export interface ProfileData {
  family: { id: string; today: string };
  /** Null for an id that is not one of this family's profiles. */
  profile: (ProfileSummary & { goal: GoalSummary | null; shelf: ShelfItem[] }) | null;
}
