import type {
  AddToShelfMutation,
  BookPageQuery,
  CurrentReadsQuery,
  EditBookPageQuery,
  EntryBeforeMoveQuery,
  FamilyQuery,
  NextBooksQuery,
  ProfilePageQuery,
  SearchBooksQuery,
  SetGoalMutation,
  SettingsAdultsQuery,
  SettingsProfilesQuery,
  Shelf,
  UnlockParentMutation,
} from './queries.generated.ts';

export {
  AddManualBookDocument as ADD_MANUAL_BOOK,
  AddReadDocument as ADD_READ,
  AddToShelfDocument as ADD_TO_SHELF,
  ApproveJoinRequestDocument as APPROVE_JOIN_REQUEST,
  BookPageDocument as BOOK_PAGE,
  CreateFamilyDocument as CREATE_FAMILY,
  CreateProfileDocument as CREATE_PROFILE,
  CurrentReadsDocument as CURRENT_READS,
  DeleteProfileDocument as DELETE_PROFILE,
  DenyJoinRequestDocument as DENY_JOIN_REQUEST,
  EditBookPageDocument as EDIT_BOOK_PAGE,
  EditManualBookDocument as EDIT_MANUAL_BOOK,
  EditProfileDocument as EDIT_PROFILE,
  EntryBeforeMoveDocument as ENTRY_BEFORE_MOVE,
  ExportGoodreadsCsvDocument as EXPORT_GOODREADS_CSV,
  FamilyDocument as FAMILY,
  FinishBookDocument as FINISH_BOOK,
  FinishDayDocument as FINISH_DAY,
  FinishedCardRatingFragmentDoc as FINISHED_CARD_RATING,
  FinishGoalDocument as FINISH_GOAL,
  ImportBookDocument as IMPORT_BOOK,
  JoinRequestCountDocument as JOIN_REQUEST_COUNT,
  JoinRequestStatusDocument as JOIN_REQUEST_STATUS,
  LastYearGoalDocument as LAST_YEAR_GOAL,
  LogProgressDocument as LOG_PROGRESS,
  MeDocument as ME,
  NextBooksDocument as NEXT_BOOKS,
  ProfilePageDocument as PROFILE,
  RateBookDocument as RATE_BOOK,
  ReadAgainDocument as READ_AGAIN,
  ReadingProgressDocument as READING_PROGRESS,
  RemoveAdultDocument as REMOVE_ADULT,
  RemoveFromShelfDocument as REMOVE_FROM_SHELF,
  RemoveGoalDocument as REMOVE_GOAL,
  RemoveReadDocument as REMOVE_READ,
  RenewParentUnlockDocument as RENEW_PARENT_UNLOCK,
  RequestToJoinDocument as REQUEST_TO_JOIN,
  ReviewBookDocument as REVIEW_BOOK,
  SearchBooksDocument as SEARCH_BOOKS,
  SearchShelfDocument as SEARCH_SHELF,
  SetGoalDocument as SET_GOAL,
  SetReadDatesDocument as SET_READ_DATES,
  SetReadingDatesDocument as SET_READING_DATES,
  SettingsAdultsDocument as SETTINGS_ADULTS,
  SettingsGoalsDocument as SETTINGS_GOALS,
  SettingsJoinRequestsDocument as SETTINGS_JOIN_REQUESTS,
  SettingsProfilesDocument as SETTINGS_PROFILES,
  SettingsTimezoneDocument as SETTINGS_TIMEZONE,
  SetTimezoneDocument as SET_TIMEZONE,
  StopReadingAgainDocument as STOP_READING_AGAIN,
  UndoMoveDocument as UNDO_MOVE,
  UndoRemovalDocument as UNDO_REMOVAL,
  UnlockParentDocument as UNLOCK_PARENT,
  UpdateProfileLookDocument as UPDATE_PROFILE_LOOK,
} from './queries.generated.ts';

export type ShelfName = Shelf;

/** `Book.id` is nullable only because a search hit shares the type; a book on a shelf always has one. */
export const idOfShelvedBook = ({ id }: { id: string | null }): string => id!;

export type NextBook = NonNullable<NextBooksQuery['profile']>['shelf'][number]['book'];

export type ParentTokenReply = UnlockParentMutation['unlockParent'];

/** A reader, as the picker and the profile page show them. `color` is `#rrggbb` (the API refuses any other shape), so it is safe in a style. */
export type ProfileSummary = FamilyQuery['family']['profiles'][number];

export type SettingsProfile = SettingsProfilesQuery['family']['profiles'][number];

export type Adult = SettingsAdultsQuery['family']['adults'][number];

// Only for AdultsSection, until #269 is merged.
export type SettingsAdultsData = SettingsAdultsQuery;

export type CurrentRead = CurrentReadsQuery['family']['currentReads'][number];

/** One book on a reader's shelf. Start and finish dates are `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; `coverUrl` is https on Hardcover's host. */
export type ShelfItem = NonNullable<ProfilePageQuery['profile']>['shelf'][number];

/** One entry on the book page: what can be edited, and the book it is about. `sourceId` is null for a book entered by hand. */
export type BookPageEntry = NonNullable<NonNullable<BookPageQuery['profile']>['entry']>;

export type Read = BookPageEntry['reads'][number];

export type MoveState = Omit<NonNullable<NonNullable<EntryBeforeMoveQuery['profile']>['entry']>, 'id'>;

export type EditableBook = NonNullable<NonNullable<EditBookPageQuery['profile']>['entry']>['book'];

/** A catalog hit from the search. `sourceId` is the catalog's id, not ours. */
export type SearchHit = SearchBooksQuery['searchBooks'][number];

export type GoalSummary = SetGoalMutation['setGoal'];

export type SavedEntry = Pick<
  AddToShelfMutation['addToShelf'],
  'id' | 'shelf' | 'dateRead' | 'readCount' | 'reads' | 'rating'
>;
