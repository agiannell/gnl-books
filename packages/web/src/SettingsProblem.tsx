import { Button, Card, Container, Flex, Heading, Text } from '@radix-ui/themes';
import { AppTheme } from './theme.tsx';

/** Stands in for the whole app when config.json can't be read, so it needs no router, API or sign-in. */
export default function SettingsProblem() {
  return (
    <AppTheme>
      <main>
        <Container size="4" px="4" py="5">
          <Card size="4" className="centered-card">
            <Flex direction="column" gap="4" align="start">
              <Heading as="h1" size="6">
                Couldn’t start Family Library
              </Heading>
              <Text size="3" role="alert">
                Check your connection, then try again.
              </Text>
              {/* A full load keeps the address, so a return from sign-in still completes. */}
              <Button type="button" size="3" onClick={() => window.location.reload()}>
                Try again
              </Button>
            </Flex>
          </Card>
        </Container>
      </main>
    </AppTheme>
  );
}
