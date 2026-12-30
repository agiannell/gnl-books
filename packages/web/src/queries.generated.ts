import type { TypedDocumentNode as DocumentNode } from '@apollo/client';
import { gql } from '@apollo/client';
/** Internal type. DO NOT USE DIRECTLY. */
type Exact<T extends { [key: string]: unknown }> = { [K in keyof T]: T[K] };
/** Internal type. DO NOT USE DIRECTLY. */
export type Incremental<T> = T | { [P in keyof T]?: P extends ' $fragmentName' | '__typename' ? T[P] : never };
export type CreateProfileInput = {
  color?: string | null | undefined;
  emoji?: string | null | undefined;
  isParent?: boolean | null | undefined;
  name: string;
};

export type ManualBookInput = {
  authors: Array<string>;
  description?: string | null | undefined;
  isbn10?: string | null | undefined;
  isbn13?: string | null | undefined;
  pages?: number | null | undefined;
  publisher?: string | null | undefined;
  releaseYear?: number | null | undefined;
  subtitle?: string | null | undefined;
  title: string;
};

export type MoveStateInput = {
  currentPage?: number | null | undefined;
  currentPercent?: number | null | undefined;
  dateRead?: string | null | undefined;
  dateStarted?: string | null | undefined;
  reads: Array<SeenReadInput>;
  shelf: Shelf;
};

export type SeenDatesInput = {
  dateRead?: string | null | undefined;
  dateStarted?: string | null | undefined;
};

export type SeenReadInput = {
  dateRead?: string | null | undefined;
  dateStarted?: string | null | undefined;
  id: string;
};

export type Shelf =
  | 'CURRENTLY_READING'
  | 'READ'
  | 'TO_READ';

export type BookPageQueryVariables = Exact<{
  id: string;
  bookId: string;
}>;


export type BookPageQuery = { profile: { id: string, name: string, entry: { id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, book: { id: string | null, sourceId: string | null, title: string, subtitle: string | null, authors: Array<string>, pages: number | null, releaseYear: number | null, coverUrl: string | null, seriesName: string | null, seriesPosition: number | null, description: string | null }, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } | null } | null };

export type EntryBeforeMoveQueryVariables = Exact<{
  id: string;
  bookId: string;
}>;


export type EntryBeforeMoveQuery = { profile: { id: string, entry: { id: string, shelf: Shelf, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } | null } | null };

export type UndoMoveMutationVariables = Exact<{
  shelfEntryId: string;
  before: MoveStateInput;
  after: MoveStateInput;
}>;


export type UndoMoveMutation = { undoMove: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type ReadingProgressQueryVariables = Exact<{
  shelfEntryId: string;
}>;


export type ReadingProgressQuery = { readingProgress: Array<{ day: string, page: number | null, percent: number | null }> };

export type EditBookPageQueryVariables = Exact<{
  id: string;
  bookId: string;
}>;


export type EditBookPageQuery = { profile: { id: string, name: string, entry: { id: string, book: { id: string | null, sourceId: string | null, title: string, subtitle: string | null, authors: Array<string>, pages: number | null, releaseYear: number | null, publisher: string | null, description: string | null } } | null } | null };

export type EditManualBookMutationVariables = Exact<{
  bookId: string;
  input: ManualBookInput;
}>;


export type EditManualBookMutation = { editManualBook: { id: string | null, title: string, subtitle: string | null, authors: Array<string>, pages: number | null, releaseYear: number | null, publisher: string | null, description: string | null } };

export type RateBookMutationVariables = Exact<{
  shelfEntryId: string;
  rating?: number | null | undefined;
}>;


export type RateBookMutation = { rateBook: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type ReviewBookMutationVariables = Exact<{
  shelfEntryId: string;
  review: string;
}>;


export type ReviewBookMutation = { reviewBook: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type LogProgressMutationVariables = Exact<{
  shelfEntryId: string;
  page?: number | null | undefined;
  percent?: number | null | undefined;
}>;


export type LogProgressMutation = { logProgress: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type FinishBookMutationVariables = Exact<{
  shelfEntryId: string;
  dateRead?: string | null | undefined;
}>;


export type FinishBookMutation = { finishBook: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type SetReadingDatesMutationVariables = Exact<{
  shelfEntryId: string;
  dateStarted?: string | null | undefined;
  dateRead?: string | null | undefined;
}>;


export type SetReadingDatesMutation = { setReadingDates: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type ReadAgainMutationVariables = Exact<{
  shelfEntryId: string;
}>;


export type ReadAgainMutation = { readAgain: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type StopReadingAgainMutationVariables = Exact<{
  shelfEntryId: string;
}>;


export type StopReadingAgainMutation = { stopReadingAgain: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type AddReadMutationVariables = Exact<{
  shelfEntryId: string;
  dateRead?: string | null | undefined;
}>;


export type AddReadMutation = { addRead: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type SetReadDatesMutationVariables = Exact<{
  readId: string;
  dateStarted?: string | null | undefined;
  dateRead?: string | null | undefined;
}>;


export type SetReadDatesMutation = { setReadDates: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type RemoveReadMutationVariables = Exact<{
  readId: string;
  seenDates?: SeenDatesInput | null | undefined;
}>;


export type RemoveReadMutation = { removeRead: { readCount: number, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type RemoveFromShelfMutationVariables = Exact<{
  shelfEntryId: string;
}>;


export type RemoveFromShelfMutation = { removeFromShelf: boolean };

export type EntryFieldsFragment = { id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> };

export type LastYearGoalQueryVariables = Exact<{
  id: string;
  year: number;
}>;


export type LastYearGoalQuery = { profile: { id: string, goal: { year: number, target: number, booksRead: number } | null } | null };

export type SettingsGoalsQueryVariables = Exact<{
  year?: number | null | undefined;
}>;


export type SettingsGoalsQuery = { family: { id: string, today: string, profiles: Array<{ id: string, name: string, goal: { year: number, target: number, booksRead: number } | null }> } };

export type SetGoalMutationVariables = Exact<{
  profileId: string;
  year: number;
  target: number;
}>;


export type SetGoalMutation = { setGoal: { year: number, target: number, booksRead: number } };

export type RemoveGoalMutationVariables = Exact<{
  profileId: string;
  year: number;
}>;


export type RemoveGoalMutation = { removeGoal: boolean };

export type FinishDayQueryVariables = Exact<{
  profileId: string;
}>;


export type FinishDayQuery = { family: { id: string, today: string }, profile: { id: string, color: string | null } | null };

export type FinishGoalQueryVariables = Exact<{
  profileId: string;
}>;


export type FinishGoalQuery = { profile: { id: string, goal: { year: number, target: number, booksRead: number } | null } | null };

export type MeQueryVariables = Exact<{ [key: string]: never; }>;


export type MeQuery = { me: { familyId: string | null } };

export type CreateFamilyMutationVariables = Exact<{
  familyName: string;
  parentName: string;
  pin: string;
}>;


export type CreateFamilyMutation = { createFamily: { id: string } };

export type RequestToJoinMutationVariables = Exact<{
  parentEmail: string;
}>;


export type RequestToJoinMutation = { requestToJoin: boolean };

export type JoinRequestStatusQueryVariables = Exact<{ [key: string]: never; }>;


export type JoinRequestStatusQuery = { joinRequestExpiresAt: string | null, joinRequestDenied: boolean, me: { familyId: string | null } };

export type JoinRequestCountQueryVariables = Exact<{ [key: string]: never; }>;


export type JoinRequestCountQuery = { family: { id: string, joinRequestCount: number } };

export type SettingsJoinRequestsQueryVariables = Exact<{ [key: string]: never; }>;


export type SettingsJoinRequestsQuery = { family: { id: string, joinRequests: Array<{ id: string, email: string, requestedAt: string, expiresAt: string }> } };

export type ApproveJoinRequestMutationVariables = Exact<{
  requestId: string;
}>;


export type ApproveJoinRequestMutation = { approveJoinRequest: boolean };

export type DenyJoinRequestMutationVariables = Exact<{
  requestId: string;
}>;


export type DenyJoinRequestMutation = { denyJoinRequest: boolean };

export type UnlockParentMutationVariables = Exact<{
  pin: string;
}>;


export type UnlockParentMutation = { unlockParent: { token: string, expiresAt: string } };

export type RenewParentUnlockMutationVariables = Exact<{ [key: string]: never; }>;


export type RenewParentUnlockMutation = { renewParentUnlock: { token: string, expiresAt: string } };

export type SearchBooksQueryVariables = Exact<{
  query: string;
}>;


export type SearchBooksQuery = { searchBooks: Array<{ sourceId: string | null, title: string, authors: Array<string>, pages: number | null, releaseYear: number | null, coverUrl: string | null, seriesName: string | null, seriesPosition: number | null }> };

export type SearchShelfQueryVariables = Exact<{
  id: string;
}>;


export type SearchShelfQuery = { profile: { id: string, name: string, shelf: Array<{ id: string, shelf: Shelf, dateRead: string | null, readCount: number, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }>, book: { id: string | null, sourceId: string | null } }> } | null };

export type ImportBookMutationVariables = Exact<{
  sourceId: string;
}>;


export type ImportBookMutation = { importBook: { id: string | null } };

export type AddManualBookMutationVariables = Exact<{
  input: ManualBookInput;
}>;


export type AddManualBookMutation = { addManualBook: { id: string | null } };

export type AddToShelfMutationVariables = Exact<{
  profileId: string;
  bookId: string;
  shelf: Shelf;
  dateRead?: string | null | undefined;
  dateUnknown?: boolean | null | undefined;
  seenRead?: SeenReadInput | null | undefined;
}>;


export type AddToShelfMutation = { addToShelf: { readCount: number, dateAdded: string, id: string, shelf: Shelf, rating: number | null, review: string | null, dateStarted: string | null, dateRead: string | null, currentPage: number | null, currentPercent: number | null, book: { id: string | null, sourceId: string | null, title: string, subtitle: string | null, authors: Array<string>, pages: number | null, releaseYear: number | null, coverUrl: string | null, seriesName: string | null, seriesPosition: number | null, description: string | null }, reads: Array<{ id: string, dateStarted: string | null, dateRead: string | null }> } };

export type SettingsProfilesQueryVariables = Exact<{ [key: string]: never; }>;


export type SettingsProfilesQuery = { family: { id: string, name: string, profiles: Array<{ id: string, name: string, emoji: string | null, color: string | null, isParent: boolean }> } };

export type CreateProfileMutationVariables = Exact<{
  input: CreateProfileInput;
}>;


export type CreateProfileMutation = { createProfile: { id: string } };

export type EditProfileMutationVariables = Exact<{
  profileId: string;
  name: string;
  isParent: boolean;
}>;


export type EditProfileMutation = { editProfile: { id: string, name: string, isParent: boolean } };

export type DeleteProfileMutationVariables = Exact<{
  profileId: string;
}>;


export type DeleteProfileMutation = { deleteProfile: boolean };

export type SettingsAdultsQueryVariables = Exact<{ [key: string]: never; }>;


export type SettingsAdultsQuery = { family: { id: string, adults: Array<{ id: string, email: string | null, isYou: boolean }> } };

export type RemoveAdultMutationVariables = Exact<{
  accountId: string;
}>;


export type RemoveAdultMutation = { removeAdult: boolean };

export type SettingsTimezoneQueryVariables = Exact<{ [key: string]: never; }>;


export type SettingsTimezoneQuery = { family: { id: string, timezone: string } };

export type SetTimezoneMutationVariables = Exact<{
  timezone: string;
}>;


export type SetTimezoneMutation = { setTimezone: { id: string, timezone: string } };

export type ExportGoodreadsCsvMutationVariables = Exact<{
  profileId: string;
}>;


export type ExportGoodreadsCsvMutation = { exportGoodreadsCsv: string };

export type FamilyQueryVariables = Exact<{ [key: string]: never; }>;


export type FamilyQuery = { family: { id: string, name: string, profiles: Array<{ id: string, name: string, emoji: string | null, color: string | null }> } };

export type CurrentReadsQueryVariables = Exact<{ [key: string]: never; }>;


export type CurrentReadsQuery = { family: { id: string, profiles: Array<{ id: string, name: string, emoji: string | null, color: string | null }>, currentReads: Array<{ profileId: string, book: { id: string | null, title: string, authors: Array<string>, coverUrl: string | null } }> } };

export type ProfilePageQueryVariables = Exact<{
  id: string;
}>;


export type ProfilePageQuery = { family: { id: string, today: string }, profile: { id: string, name: string, emoji: string | null, color: string | null, goal: { year: number, target: number, booksRead: number } | null, shelf: Array<{ id: string, shelf: Shelf, rating: number | null, dateAdded: string, dateRead: string | null, readCount: number, currentPage: number | null, currentPercent: number | null, book: { id: string | null, title: string, authors: Array<string>, pages: number | null, coverUrl: string | null, seriesName: string | null, seriesPosition: number | null } }> } | null };

export type UpdateProfileLookMutationVariables = Exact<{
  profileId: string;
  emoji?: string | null | undefined;
  color?: string | null | undefined;
}>;


export type UpdateProfileLookMutation = { updateProfileLook: { id: string, emoji: string | null, color: string | null } };

export type UndoRemovalMutationVariables = Exact<{
  profileId: string;
  bookId: string;
  shelfEntryId: string;
}>;


export type UndoRemovalMutation = { undoRemoval: { id: string, shelf: Shelf } };

export type FinishedCardRatingFragment = { rating: number | null };

export type NextBooksQueryVariables = Exact<{
  id: string;
}>;


export type NextBooksQuery = { profile: { id: string, shelf: Array<{ id: string, book: { id: string | null, title: string } }> } | null };

export const EntryFieldsFragmentDoc = gql`
    fragment EntryFields on ShelfEntry {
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
}
    ` as unknown as DocumentNode<EntryFieldsFragment, unknown>;
export const FinishedCardRatingFragmentDoc = gql`
    fragment FinishedCardRating on ShelfEntry {
  rating
}
    ` as unknown as DocumentNode<FinishedCardRatingFragment, unknown>;
export const BookPageDocument = gql`
    query BookPage($id: ID!, $bookId: ID!) {
  profile(id: $id) {
    id
    name
    entry(bookId: $bookId) {
      ...EntryFields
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
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<BookPageQuery, BookPageQueryVariables>;
export const EntryBeforeMoveDocument = gql`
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
    ` as unknown as DocumentNode<EntryBeforeMoveQuery, EntryBeforeMoveQueryVariables>;
export const UndoMoveDocument = gql`
    mutation UndoMove($shelfEntryId: ID!, $before: MoveStateInput!, $after: MoveStateInput!) {
  undoMove(shelfEntryId: $shelfEntryId, before: $before, after: $after) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<UndoMoveMutation, UndoMoveMutationVariables>;
export const ReadingProgressDocument = gql`
    query ReadingProgress($shelfEntryId: ID!) {
  readingProgress(shelfEntryId: $shelfEntryId) {
    day
    page
    percent
  }
}
    ` as unknown as DocumentNode<ReadingProgressQuery, ReadingProgressQueryVariables>;
export const EditBookPageDocument = gql`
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
    ` as unknown as DocumentNode<EditBookPageQuery, EditBookPageQueryVariables>;
export const EditManualBookDocument = gql`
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
    ` as unknown as DocumentNode<EditManualBookMutation, EditManualBookMutationVariables>;
export const RateBookDocument = gql`
    mutation RateBook($shelfEntryId: ID!, $rating: Int) {
  rateBook(shelfEntryId: $shelfEntryId, rating: $rating) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<RateBookMutation, RateBookMutationVariables>;
export const ReviewBookDocument = gql`
    mutation ReviewBook($shelfEntryId: ID!, $review: String!) {
  reviewBook(shelfEntryId: $shelfEntryId, review: $review) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<ReviewBookMutation, ReviewBookMutationVariables>;
export const LogProgressDocument = gql`
    mutation LogProgress($shelfEntryId: ID!, $page: Int, $percent: Float) {
  logProgress(
    shelfEntryId: $shelfEntryId
    page: $page
    percent: $percent
    source: WEB
  ) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<LogProgressMutation, LogProgressMutationVariables>;
export const FinishBookDocument = gql`
    mutation FinishBook($shelfEntryId: ID!, $dateRead: String) {
  finishBook(shelfEntryId: $shelfEntryId, dateRead: $dateRead) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<FinishBookMutation, FinishBookMutationVariables>;
export const SetReadingDatesDocument = gql`
    mutation SetReadingDates($shelfEntryId: ID!, $dateStarted: String, $dateRead: String) {
  setReadingDates(
    shelfEntryId: $shelfEntryId
    dateStarted: $dateStarted
    dateRead: $dateRead
  ) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<SetReadingDatesMutation, SetReadingDatesMutationVariables>;
export const ReadAgainDocument = gql`
    mutation ReadAgain($shelfEntryId: ID!) {
  readAgain(shelfEntryId: $shelfEntryId) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<ReadAgainMutation, ReadAgainMutationVariables>;
export const StopReadingAgainDocument = gql`
    mutation StopReadingAgain($shelfEntryId: ID!) {
  stopReadingAgain(shelfEntryId: $shelfEntryId) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<StopReadingAgainMutation, StopReadingAgainMutationVariables>;
export const AddReadDocument = gql`
    mutation AddRead($shelfEntryId: ID!, $dateRead: String) {
  addRead(shelfEntryId: $shelfEntryId, dateRead: $dateRead) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<AddReadMutation, AddReadMutationVariables>;
export const SetReadDatesDocument = gql`
    mutation SetReadDates($readId: ID!, $dateStarted: String, $dateRead: String) {
  setReadDates(readId: $readId, dateStarted: $dateStarted, dateRead: $dateRead) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<SetReadDatesMutation, SetReadDatesMutationVariables>;
export const RemoveReadDocument = gql`
    mutation RemoveRead($readId: ID!, $seenDates: SeenDatesInput) {
  removeRead(readId: $readId, seenDates: $seenDates) {
    readCount
    ...EntryFields
  }
}
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<RemoveReadMutation, RemoveReadMutationVariables>;
export const RemoveFromShelfDocument = gql`
    mutation RemoveFromShelf($shelfEntryId: ID!) {
  removeFromShelf(shelfEntryId: $shelfEntryId)
}
    ` as unknown as DocumentNode<RemoveFromShelfMutation, RemoveFromShelfMutationVariables>;
export const LastYearGoalDocument = gql`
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
    ` as unknown as DocumentNode<LastYearGoalQuery, LastYearGoalQueryVariables>;
export const SettingsGoalsDocument = gql`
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
    ` as unknown as DocumentNode<SettingsGoalsQuery, SettingsGoalsQueryVariables>;
export const SetGoalDocument = gql`
    mutation SetGoal($profileId: ID!, $year: Int!, $target: Int!) {
  setGoal(profileId: $profileId, year: $year, target: $target) {
    year
    target
    booksRead
  }
}
    ` as unknown as DocumentNode<SetGoalMutation, SetGoalMutationVariables>;
export const RemoveGoalDocument = gql`
    mutation RemoveGoal($profileId: ID!, $year: Int!) {
  removeGoal(profileId: $profileId, year: $year)
}
    ` as unknown as DocumentNode<RemoveGoalMutation, RemoveGoalMutationVariables>;
export const FinishDayDocument = gql`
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
    ` as unknown as DocumentNode<FinishDayQuery, FinishDayQueryVariables>;
export const FinishGoalDocument = gql`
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
    ` as unknown as DocumentNode<FinishGoalQuery, FinishGoalQueryVariables>;
export const MeDocument = gql`
    query Me {
  me {
    familyId
  }
}
    ` as unknown as DocumentNode<MeQuery, MeQueryVariables>;
export const CreateFamilyDocument = gql`
    mutation CreateFamily($familyName: String!, $parentName: String!, $pin: String!) {
  createFamily(familyName: $familyName, parentName: $parentName, pin: $pin) {
    id
  }
}
    ` as unknown as DocumentNode<CreateFamilyMutation, CreateFamilyMutationVariables>;
export const RequestToJoinDocument = gql`
    mutation RequestToJoin($parentEmail: String!) {
  requestToJoin(parentEmail: $parentEmail)
}
    ` as unknown as DocumentNode<RequestToJoinMutation, RequestToJoinMutationVariables>;
export const JoinRequestStatusDocument = gql`
    query JoinRequestStatus {
  joinRequestExpiresAt
  joinRequestDenied
  me {
    familyId
  }
}
    ` as unknown as DocumentNode<JoinRequestStatusQuery, JoinRequestStatusQueryVariables>;
export const JoinRequestCountDocument = gql`
    query JoinRequestCount {
  family {
    id
    joinRequestCount
  }
}
    ` as unknown as DocumentNode<JoinRequestCountQuery, JoinRequestCountQueryVariables>;
export const SettingsJoinRequestsDocument = gql`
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
    ` as unknown as DocumentNode<SettingsJoinRequestsQuery, SettingsJoinRequestsQueryVariables>;
export const ApproveJoinRequestDocument = gql`
    mutation ApproveJoinRequest($requestId: ID!) {
  approveJoinRequest(requestId: $requestId)
}
    ` as unknown as DocumentNode<ApproveJoinRequestMutation, ApproveJoinRequestMutationVariables>;
export const DenyJoinRequestDocument = gql`
    mutation DenyJoinRequest($requestId: ID!) {
  denyJoinRequest(requestId: $requestId)
}
    ` as unknown as DocumentNode<DenyJoinRequestMutation, DenyJoinRequestMutationVariables>;
export const UnlockParentDocument = gql`
    mutation UnlockParent($pin: String!) {
  unlockParent(pin: $pin) {
    token
    expiresAt
  }
}
    ` as unknown as DocumentNode<UnlockParentMutation, UnlockParentMutationVariables>;
export const RenewParentUnlockDocument = gql`
    mutation RenewParentUnlock {
  renewParentUnlock {
    token
    expiresAt
  }
}
    ` as unknown as DocumentNode<RenewParentUnlockMutation, RenewParentUnlockMutationVariables>;
export const SearchBooksDocument = gql`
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
    ` as unknown as DocumentNode<SearchBooksQuery, SearchBooksQueryVariables>;
export const SearchShelfDocument = gql`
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
    ` as unknown as DocumentNode<SearchShelfQuery, SearchShelfQueryVariables>;
export const ImportBookDocument = gql`
    mutation ImportBook($sourceId: String!) {
  importBook(sourceId: $sourceId) {
    id
  }
}
    ` as unknown as DocumentNode<ImportBookMutation, ImportBookMutationVariables>;
export const AddManualBookDocument = gql`
    mutation AddManualBook($input: ManualBookInput!) {
  addManualBook(input: $input) {
    id
  }
}
    ` as unknown as DocumentNode<AddManualBookMutation, AddManualBookMutationVariables>;
export const AddToShelfDocument = gql`
    mutation AddToShelf($profileId: ID!, $bookId: ID!, $shelf: Shelf!, $dateRead: String, $dateUnknown: Boolean, $seenRead: SeenReadInput) {
  addToShelf(
    profileId: $profileId
    bookId: $bookId
    shelf: $shelf
    dateRead: $dateRead
    dateUnknown: $dateUnknown
    seenRead: $seenRead
  ) {
    readCount
    ...EntryFields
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
    ${EntryFieldsFragmentDoc}` as unknown as DocumentNode<AddToShelfMutation, AddToShelfMutationVariables>;
export const SettingsProfilesDocument = gql`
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
    ` as unknown as DocumentNode<SettingsProfilesQuery, SettingsProfilesQueryVariables>;
export const CreateProfileDocument = gql`
    mutation CreateProfile($input: CreateProfileInput!) {
  createProfile(input: $input) {
    id
  }
}
    ` as unknown as DocumentNode<CreateProfileMutation, CreateProfileMutationVariables>;
export const EditProfileDocument = gql`
    mutation EditProfile($profileId: ID!, $name: String!, $isParent: Boolean!) {
  editProfile(profileId: $profileId, name: $name, isParent: $isParent) {
    id
    name
    isParent
  }
}
    ` as unknown as DocumentNode<EditProfileMutation, EditProfileMutationVariables>;
export const DeleteProfileDocument = gql`
    mutation DeleteProfile($profileId: ID!) {
  deleteProfile(profileId: $profileId)
}
    ` as unknown as DocumentNode<DeleteProfileMutation, DeleteProfileMutationVariables>;
export const SettingsAdultsDocument = gql`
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
    ` as unknown as DocumentNode<SettingsAdultsQuery, SettingsAdultsQueryVariables>;
export const RemoveAdultDocument = gql`
    mutation RemoveAdult($accountId: ID!) {
  removeAdult(accountId: $accountId)
}
    ` as unknown as DocumentNode<RemoveAdultMutation, RemoveAdultMutationVariables>;
export const SettingsTimezoneDocument = gql`
    query SettingsTimezone {
  family {
    id
    timezone
  }
}
    ` as unknown as DocumentNode<SettingsTimezoneQuery, SettingsTimezoneQueryVariables>;
export const SetTimezoneDocument = gql`
    mutation SetTimezone($timezone: String!) {
  setTimezone(timezone: $timezone) {
    id
    timezone
  }
}
    ` as unknown as DocumentNode<SetTimezoneMutation, SetTimezoneMutationVariables>;
export const ExportGoodreadsCsvDocument = gql`
    mutation ExportGoodreadsCsv($profileId: ID!) {
  exportGoodreadsCsv(profileId: $profileId)
}
    ` as unknown as DocumentNode<ExportGoodreadsCsvMutation, ExportGoodreadsCsvMutationVariables>;
export const FamilyDocument = gql`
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
    ` as unknown as DocumentNode<FamilyQuery, FamilyQueryVariables>;
export const CurrentReadsDocument = gql`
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
    ` as unknown as DocumentNode<CurrentReadsQuery, CurrentReadsQueryVariables>;
export const ProfilePageDocument = gql`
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
    ` as unknown as DocumentNode<ProfilePageQuery, ProfilePageQueryVariables>;
export const UpdateProfileLookDocument = gql`
    mutation UpdateProfileLook($profileId: ID!, $emoji: String, $color: String) {
  updateProfileLook(profileId: $profileId, emoji: $emoji, color: $color) {
    id
    emoji
    color
  }
}
    ` as unknown as DocumentNode<UpdateProfileLookMutation, UpdateProfileLookMutationVariables>;
export const UndoRemovalDocument = gql`
    mutation UndoRemoval($profileId: ID!, $bookId: ID!, $shelfEntryId: ID!) {
  undoRemoval(profileId: $profileId, bookId: $bookId, shelfEntryId: $shelfEntryId) {
    id
    shelf
  }
}
    ` as unknown as DocumentNode<UndoRemovalMutation, UndoRemovalMutationVariables>;
export const NextBooksDocument = gql`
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
    ` as unknown as DocumentNode<NextBooksQuery, NextBooksQueryVariables>;