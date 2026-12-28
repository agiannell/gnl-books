import { useQuery } from '@apollo/client/react';
import { EnvelopeClosedIcon, GearIcon } from '@radix-ui/react-icons';
import { Button, Callout, Card, Flex, Link as ThemeLink, Text, VisuallyHidden } from '@radix-ui/themes';
import { Link } from 'react-router';
import ColorChooser from './ColorChooser.tsx';
import Cover from './Cover.tsx';
import { type LatestRead, latestReads } from './currentReads.ts';
import PageHeading from './PageHeading.tsx';
import {
  CURRENT_READS,
  type CurrentReadsData,
  JOIN_REQUEST_COUNT,
  type JoinRequestCountData,
  type ProfileSummary,
} from './queries.ts';
import ReaderAvatar from './ReaderAvatar.tsx';
import { readerColor } from './readerLook.ts';

function ReaderCard({ profile, reading }: { profile: ProfileSummary; reading: LatestRead | undefined }) {
  return (
    <Card asChild size="3">
      <Link
        to={`/p/${profile.id}`}
        className="reader-card"
        style={readerColor(profile.color)}
      >
        <Flex align="center" gap="4" height="100%">
          <ReaderAvatar reader={profile} />
          <div className="reader-words">
            <Text size="6" weight="bold" className="reader-name">
              {profile.name}
            </Text>
            {reading && (
              <div className="reader-reading">
                <VisuallyHidden>, reading </VisuallyHidden>
                <Cover url={reading.book.coverUrl} size="xs" />
                <div className="reader-books">
                  <Text as="div" size="2" className="reader-title">
                    {reading.book.title}
                  </Text>
                  {reading.others > 0 && (
                    <Text as="div" size="1" color="gray" className="reader-others">
                      and {reading.others} more
                    </Text>
                  )}
                </div>
              </div>
            )}
          </div>
        </Flex>
      </Link>
    </Card>
  );
}

function JoinRequestNote() {
  // Never from the cache: a number from before a parent answered would bring the note back.
  const { data } = useQuery<JoinRequestCountData>(JOIN_REQUEST_COUNT, { fetchPolicy: 'network-only' });
  const count = data?.family.joinRequestCount;
  if (!count) return null;
  return (
    <Callout.Root highContrast>
      <Callout.Icon>
        <EnvelopeClosedIcon />
      </Callout.Icon>
      <Callout.Text>
        {count === 1 ? 'Someone is' : `${count} people are`} asking to join your family. A parent can answer in{' '}
        <ThemeLink asChild highContrast underline="always">
          <Link to="/settings">Parent settings</Link>
        </ThemeLink>
        .
      </Callout.Text>
    </Callout.Root>
  );
}

/** "Who's reading?": one big tap target per profile. The choice is only a convenience, not a security boundary. */
export default function ProfilePicker({ familyName, profiles }: { familyName: string; profiles: ProfileSummary[] }) {
  // Asked apart from the family, so choosing a reader never waits for it or depends on it.
  const { data } = useQuery<CurrentReadsData>(CURRENT_READS, { fetchPolicy: 'cache-and-network' });
  const reads = latestReads(data?.family.currentReads ?? []);
  return (
    <Flex direction="column" gap="5">
      <Flex direction="column" gap="1">
        <PageHeading titleParts={[]} size={{ initial: '7', sm: '8' }}>
          Who’s reading?
        </PageHeading>
        <Text size="4" color="gray">
          {familyName}
        </Text>
      </Flex>
      <ul className="card-grid">
        {profiles.map((profile) => (
          <li key={profile.id}>
            <ReaderCard profile={profile} reading={reads.get(profile.id)} />
          </li>
        ))}
      </ul>
      {/* Below the cards, so that arriving late it moves none of them. */}
      <JoinRequestNote />
      {profiles.length === 1 && (
        <Text as="p" size="3">
          <ThemeLink asChild highContrast underline="always">
            <Link to="/settings">Add the rest of your family in Parent settings</Link>
          </ThemeLink>
        </Text>
      )}
      <Flex>
        <Button asChild variant="ghost" color="gray" size="2">
          <Link to="/settings">
            <GearIcon aria-hidden="true" />
            Parent settings
          </Link>
        </Button>
      </Flex>
      <ColorChooser />
    </Flex>
  );
}
