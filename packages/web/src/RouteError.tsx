import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { Link } from 'react-router';
import PageHeading from './PageHeading.tsx';

/** Shown in place of a page that crashed while rendering. React logs the error itself. */
export default function RouteError() {
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="3" align="start">
        <Text size="8" aria-hidden="true">
          🛠️
        </Text>
        <PageHeading titleParts={['Something went wrong']} size="6">
          Something went wrong
        </PageHeading>
        <Text color="gray">This page hit a problem. Going home or reloading usually fixes it.</Text>
        <Flex gap="3" wrap="wrap">
          <Button asChild size="3" variant="soft" highContrast>
            <Link to="/">Go home</Link>
          </Button>
          <Button type="button" size="3" variant="soft" color="gray" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}
