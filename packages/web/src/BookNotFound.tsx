import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { Link } from 'react-router';
import PageHeading from './PageHeading.tsx';

export default function BookNotFound({ profileId, readerName }: { profileId: string; readerName: string }) {
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="3" align="start">
        <PageHeading titleParts={['Book not found', readerName]} size="6">
          Book not found
        </PageHeading>
        <Text color="gray">This book is not on {readerName}’s shelves.</Text>
        <Button asChild variant="soft" highContrast size="3">
          <Link to={`/p/${profileId}`}>Back to the shelves</Link>
        </Button>
      </Flex>
    </Card>
  );
}
