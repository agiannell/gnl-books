import { useQuery } from '@apollo/client/react';
import { Flex } from '@radix-ui/themes';
import { useParams } from 'react-router';
import FamilyReading from './FamilyReading.tsx';
import NotFound from './NotFound.tsx';
import { PROFILE, type ProfileData } from './queries.ts';
import ReaderGoal from './ReaderGoal.tsx';
import ReaderHeader from './ReaderHeader.tsx';
import Shelves from './Shelves.tsx';
import { ErrorAlert, Loading } from './ui.tsx';

/** One reader's page: their goal and their shelves. */
export default function ProfilePage() {
  const { profileId = '' } = useParams();
  // Keyed, so that nothing open, typed or measured for one reader stays for the next.
  return <Reader key={profileId} profileId={profileId} />;
}

function Reader({ profileId }: { profileId: string }) {
  // Show what is cached at once but always ask again: books are added on the search page, where this
  // query is not active, so a refetch from there would not reach it.
  const { data, error, refetch } = useQuery<ProfileData>(PROFILE, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });

  if (!data) return error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />;
  // The API answers null for another family's id and for a malformed one alike.
  if (!data.profile) return <NotFound />;

  const { goal, shelf } = data.profile;
  return (
    <Flex direction="column" gap="5">
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      <ReaderHeader profile={data.profile} />
      <ReaderGoal profileId={profileId} goal={goal} today={data.family.today} />
      <Shelves items={shelf} profileId={profileId} readerName={data.profile.name} />
      <FamilyReading profileId={profileId} shelf={shelf} />
    </Flex>
  );
}
