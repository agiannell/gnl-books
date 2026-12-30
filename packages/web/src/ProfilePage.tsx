import { useQuery } from '@apollo/client/react';
import { Flex } from '@radix-ui/themes';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import FamilyReading from './FamilyReading.tsx';
import NotFound from './NotFound.tsx';
import { ProfilePageDocument } from './queries.generated.ts';
import ReaderGoal from './ReaderGoal.tsx';
import ReaderHeader from './ReaderHeader.tsx';
import RemovalUndo from './RemovalUndo.tsx';
import Shelves from './Shelves.tsx';
import { ErrorAlert, Loading } from './ui.tsx';
import type { Removal } from './useUndoRemoval.ts';

function useRemovalJustMade(): Removal | null {
  const { state, pathname, search } = useLocation();
  const navigate = useNavigate();
  const arrivedWith = (state as { removed?: Removal } | null)?.removed;
  const [removal] = useState(arrivedWith ?? null);

  // Taken out of the history, so that coming back to this page later finds nothing.
  useEffect(() => {
    if (arrivedWith) void navigate({ pathname, search }, { replace: true, preventScrollReset: true });
  }, [arrivedWith, navigate, pathname, search]);

  return removal;
}

/** One reader's page: their goal and their shelves. */
export default function ProfilePage() {
  const { profileId = '' } = useParams();
  return <Reader key={profileId} profileId={profileId} />;
}

function Reader({ profileId }: { profileId: string }) {
  // Show what is cached at once but always ask again: books are added on the search page, where this
  // query is not active, so a refetch from there would not reach it.
  const { data, error, refetch } = useQuery(ProfilePageDocument, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });
  const removal = useRemovalJustMade();

  if (!data) return error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />;
  // The API answers null for another family's id and for a malformed one alike.
  if (!data.profile) return <NotFound />;

  const { goal, shelf } = data.profile;
  return (
    <Flex direction="column" gap="5">
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      <ReaderHeader profile={data.profile} />
      {removal && <RemovalUndo profileId={profileId} removal={removal} />}
      <ReaderGoal profileId={profileId} goal={goal} today={data.family.today} />
      <Shelves items={shelf} profileId={profileId} readerName={data.profile.name} />
      <FamilyReading profileId={profileId} shelf={shelf} />
    </Flex>
  );
}
