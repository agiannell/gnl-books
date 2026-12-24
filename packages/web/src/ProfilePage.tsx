import { useQuery } from '@apollo/client/react';
import { Button, Flex } from '@radix-ui/themes';
import { Link, useParams } from 'react-router';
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
  // Show what is cached at once but always ask again: books are added on the search page, where this
  // query is not active, so a refetch from there would not reach it.
  const { data, loading, error, refetch } = useQuery<ProfileData>(PROFILE, {
    variables: { id: profileId },
    fetchPolicy: 'cache-and-network',
  });

  if (error) return <ErrorAlert error={error} onRetry={refetch} />;
  if (loading || !data) return <Loading />;
  // The API answers null for another family's id and for a malformed one alike.
  if (!data.profile) return <NotFound />;

  const { goal, shelf } = data.profile;
  return (
    <Flex direction="column" gap="5">
      <ReaderHeader profile={data.profile} />
      <ReaderGoal profileId={profileId} goal={goal} today={data.family.today} />
      <Shelves items={shelf} profileId={profileId} />
      <FamilyReading profileId={profileId} shelf={shelf} />
      <Flex>
        <Button asChild variant="ghost" color="gray">
          <Link to="/">Switch reader</Link>
        </Button>
      </Flex>
    </Flex>
  );
}
