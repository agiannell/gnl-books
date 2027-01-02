import { LockClosedIcon } from '@radix-ui/react-icons';
import { Button, Flex, Text } from '@radix-ui/themes';
import { useAuth } from 'react-oidc-context';
import AdultsSection from './AdultsSection.tsx';
import BackLink from './BackLink.tsx';
import ExportSection from './ExportSection.tsx';
import GoalsSection from './GoalsSection.tsx';
import JoinRequestsSection from './JoinRequestsSection.tsx';
import PageHeading from './PageHeading.tsx';
import ParentGate from './ParentGate.tsx';
import { useParentSession } from './ParentSessionProvider.tsx';
import ProfilesSection from './ProfilesSection.tsx';
import TimezoneSection from './TimezoneSection.tsx';

/** Everything only a parent may change. Behind the PIN; the sections arrive one at a time. */
export default function SettingsPage() {
  const email = useAuth().user?.profile.email;
  const { lock } = useParentSession();
  return (
    <Flex direction="column" gap="5">
      <BackLink to="/">Back to who’s reading</BackLink>
      <ParentGate>
        <Flex direction="column" gap="1">
          <Flex justify="between" align="center" gap="3" wrap="wrap">
            <PageHeading titleParts={['Settings']} size={{ initial: '7', sm: '8' }}>
              Settings
            </PageHeading>
            <Button type="button" variant="soft" color="gray" onClick={lock}>
              <LockClosedIcon aria-hidden="true" />
              Lock
            </Button>
          </Flex>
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
    </Flex>
  );
}
