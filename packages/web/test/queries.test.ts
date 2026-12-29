import { gql } from '@apollo/client';
import { type DocumentNode, type FieldNode, Kind, type SelectionSetNode, visit } from 'graphql';
import { describe, expect, it } from 'vitest';
import {
  ADD_TO_SHELF,
  BOOK_PAGE,
  CURRENT_READS,
  EDIT_BOOK_PAGE,
  ENTRY_BEFORE_MOVE,
  FAMILY,
  FINISH_DAY,
  JOIN_REQUEST_COUNT,
  PROFILE,
  SEARCH_BOOKS,
  SEARCH_SHELF,
  SETTINGS_ADULTS,
  SETTINGS_GOALS,
  SETTINGS_JOIN_REQUESTS,
  SETTINGS_PROFILES,
  SETTINGS_TIMEZONE,
} from '../src/queries.ts';

// The fake API in the other tests answers with an `id` whether or not a query asked for it, so
// they cannot see a query that forgot it. A real server sends only what was asked for.
const fieldsOf = (doc: DocumentNode, selectionSet: SelectionSetNode | undefined): FieldNode[] =>
  (selectionSet?.selections ?? []).flatMap((s) => {
    if (s.kind === Kind.FIELD) return [s];
    if (s.kind === Kind.INLINE_FRAGMENT) return fieldsOf(doc, s.selectionSet);
    const fragment = doc.definitions.find((d) => d.kind === Kind.FRAGMENT_DEFINITION && d.name.value === s.name.value);
    if (fragment?.kind !== Kind.FRAGMENT_DEFINITION) throw new Error(`no fragment ${s.name.value}`);
    return fieldsOf(doc, fragment.selectionSet);
  });

const familyFields = (doc: DocumentNode) => {
  const operation = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  if (operation?.kind !== Kind.OPERATION_DEFINITION) throw new Error('no operation');
  const family = fieldsOf(doc, operation.selectionSet).find((f) => f.name.value === 'family');
  return fieldsOf(doc, family?.selectionSet).map((f) => f.name.value);
};

/** Every field name a document asks for, anywhere in it. */
const fieldNames = (doc: DocumentNode) => {
  const names = new Set<string>();
  visit(doc, { Field: (node) => void names.add(node.name.value) });
  return names;
};

// The fake API in the other tests answers with a `coverUrl` whether or not a query asked for it, so a
// query that forgot it would still show covers in the tests and none in the real app.
describe('the queries that show books', () => {
  it.each([
    ['ProfilePage', PROFILE],
    ['BookPage', BOOK_PAGE],
    ['SearchBooks', SEARCH_BOOKS],
    ['CurrentReads', CURRENT_READS],
  ])('%s asks for the cover', (_name, doc) => {
    expect(fieldNames(doc).has('coverUrl')).toBe(true);
  });

  it('sees a query that leaves it out', () => {
    expect(fieldNames(FAMILY).has('coverUrl')).toBe(false);
  });

  it('ProfilePage asks for the day a book was added, which the shelves sort by', () => {
    expect(fieldNames(PROFILE).has('dateAdded')).toBe(true);
  });
});

/** The dotted paths asked for under the field found by following `path` from the operation. */
const pathsUnder = (doc: DocumentNode, ...path: string[]) => {
  const operation = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
  if (operation?.kind !== Kind.OPERATION_DEFINITION) throw new Error('no operation');
  let selectionSet: SelectionSetNode | undefined = operation.selectionSet;
  for (const name of path) selectionSet = fieldsOf(doc, selectionSet).find((f) => f.name.value === name)?.selectionSet;
  if (!selectionSet) throw new Error(`nothing under ${path.join('.')}`);
  const paths = (set: SelectionSetNode | undefined, prefix: string): string[] =>
    fieldsOf(doc, set).flatMap((f) => [prefix + f.name.value, ...paths(f.selectionSet, `${prefix}${f.name.value}.`)]);
  return paths(selectionSet, '');
};

// An entry the mutation adds to a cached shelf that lacks a field leaves that query with nothing to show.
describe('the reply to adding a book to a shelf', () => {
  it.each([
    ['ProfilePage', PROFILE, 'shelf'],
    ['BookPage', BOOK_PAGE, 'entry'],
    ['SearchShelf', SEARCH_SHELF, 'shelf'],
  ])('has every field of an entry that %s reads', (_name, doc, field) => {
    const returned = new Set(pathsUnder(ADD_TO_SHELF, 'addToShelf'));
    expect(pathsUnder(doc, 'profile', field).filter((path) => !returned.has(path))).toEqual([]);
  });
});

describe('the queries about one book', () => {
  it.each([
    ['BookPage', BOOK_PAGE],
    ['EntryBeforeMove', ENTRY_BEFORE_MOVE],
    ['EditBookPage', EDIT_BOOK_PAGE],
  ])('%s does not ask for the shelf', (_name, doc) => {
    expect(pathsUnder(doc, 'profile')).not.toContain('shelf');
    expect(pathsUnder(doc, 'profile')).toContain('entry');
  });
});

const sources = import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });

// A document written in a source file is not checked against the schema, and its type is written by hand.
describe('the app’s source', () => {
  it('writes no document outside the .graphql files', () => {
    const writers = Object.keys(sources).filter((path) => /\bgql\b|graphql-tag/.test(sources[path]!));
    expect(writers).toEqual(['../src/queries.generated.ts']);
  });
});

describe('the queries that read the family', () => {
  // With the id, Apollo keeps the family as one object and merges what each query reads. Without it a
  // query that skips `name` replaces the whole object, and the others ask the API again.
  it.each([
    ['Family', FAMILY],
    ['ProfilePage', PROFILE],
    ['SettingsProfiles', SETTINGS_PROFILES],
    ['SettingsAdults', SETTINGS_ADULTS],
    ['SettingsGoals', SETTINGS_GOALS],
    ['SettingsTimezone', SETTINGS_TIMEZONE],
    ['SettingsJoinRequests', SETTINGS_JOIN_REQUESTS],
    ['JoinRequestCount', JOIN_REQUEST_COUNT],
    ['FinishDay', FINISH_DAY],
    ['CurrentReads', CURRENT_READS],
  ])('%s asks for the family’s id', (_name, doc) => {
    expect(familyFields(doc)).toContain('id');
  });

  it('sees a query that leaves it out', () => {
    const without = gql`
      query Without {
        family {
          name
        }
      }
    `;
    expect(familyFields(without)).toEqual(['name']);
  });
});
