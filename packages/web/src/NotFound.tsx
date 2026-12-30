import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { Link } from 'react-router';
import PageHeading from './PageHeading.tsx';

/** For an address no page answers to, and for a profile that is not in this family. */
export default function NotFound() {
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="3" align="start">
        <Text size="8" aria-hidden="true">
          🔍
        </Text>
        <PageHeading titleParts={['Page not found']} size="6">
          Page not found
        </PageHeading>
        <Text color="gray">That page is not here. Maybe the link is old.</Text>
        <Button asChild size="3" variant="soft" highContrast>
          <Link to="/">Back to who’s reading</Link>
        </Button>
      </Flex>
    </Card>
  );
}
