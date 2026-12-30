import type { CurrentReadsQuery } from './queries.generated.ts';
import type { ProfileSummary } from './readerLook.ts';

export type CurrentRead = CurrentReadsQuery['family']['currentReads'][number];

export interface LatestRead {
  book: CurrentRead['book'];
  others: number;
}

/** Expects newest first. */
export function latestReads(currentReads: CurrentRead[]) {
  const latest = new Map<string, LatestRead>();
  for (const { profileId, book } of currentReads) {
    const earlier = latest.get(profileId);
    if (earlier) earlier.others += 1;
    else latest.set(profileId, { book, others: 0 });
  }
  return latest;
}

export function othersReads(currentReads: CurrentRead[], profiles: ProfileSummary[], readerId: string) {
  const books = new Map<CurrentRead['book']['id'], { book: CurrentRead['book']; readerIds: Set<string> }>();
  for (const { profileId, book } of currentReads) {
    if (profileId === readerId) continue;
    const listed = books.get(book.id);
    if (listed) listed.readerIds.add(profileId);
    else books.set(book.id, { book, readerIds: new Set([profileId]) });
  }

  return [...books.values()]
    .map(({ book, readerIds }) => ({
      book,
      // In the family's own order, so that nobody is ranked.
      readerNames: profiles.filter((profile) => readerIds.has(profile.id)).map((profile) => profile.name),
    }))
    .filter(({ readerNames }) => readerNames.length > 0);
}
