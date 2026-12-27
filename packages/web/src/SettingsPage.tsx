import { Button, Flex, Text } from '@radix-ui/themes';
import { useAuth } from 'react-oidc-context';
import { Link } from 'react-router';
import AdultsSection from './AdultsSection.tsx';
import ExportSection from './ExportSection.tsx';
import GoalsSection from './GoalsSection.tsx';
import JoinRequestsSection from './JoinRequestsSection.tsx';
import PageHeading from './PageHeading.tsx';
import ParentGate from './ParentGate.tsx';
import ProfilesSection from './ProfilesSection.tsx';
import TimezoneSection from './TimezoneSection.tsx';

/** Everything only a parent may change. Behind the PIN; the sections arrive one at a time. */
export default function SettingsPage() {
  const email = useAuth().user?.profile.email;
  return (
    <Flex direction="column" gap="5">
      <ParentGate>
        <Flex direction="column" gap="1">
          <PageHeading titleParts={['Settings']} size={{ initial: '7', sm: '8' }}>
            Settings
          </PageHeading>
          {email && (
            <Text as="p" color="gray" className="signed-in-email">
              Signed in as {email}
            </Text>
          )}
        </Flex>
        <ProfilesSection />
        <AdultsSection />
        <JoinRequestsSection />
        <GoalsSection />
        <TimezoneSection />
        <ExportSection />
      </ParentGate>
      <Flex>
        <Button asChild variant="ghost" color="gray">
          <Link to="/">Back to who’s reading</Link>
        </Button>
      </Flex>
    </Flex>
  );
}
