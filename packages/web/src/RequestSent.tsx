import { useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { useEffect, useState } from 'react';
import PageHeading from './PageHeading.tsx';
import { JOIN_REQUEST_STATUS } from './queries.ts';
import { describeError } from './errors.ts';
import { formatClockTime, formatLocalDay } from './format.ts';
import { Alert } from './ui.tsx';

const CHECK_EVERY_MS = 30_000;

// What a check brings back is not read here: it goes to the cache, where NoFamily and Home see it.
export default function RequestSent({
  email,
  expiresAt,
  onChangeEmail,
  onCreateInstead,
}: {
  /** Only known until a reload: it is not stored for an email that may belong to nobody. */
  email: string | undefined;
  expiresAt: string | null;
  onChangeEmail: () => void;
  onCreateInstead: () => void;
}) {
  const { refetch } = useQuery(JOIN_REQUEST_STATUS, {
    pollInterval: CHECK_EVERY_MS,
    skipPollAttempt: () => document.visibilityState === 'hidden',
  });
  const [checking, setChecking] = useState(false);
  const [nothingNewAt, setNothingNewAt] = useState<Date>();
  const [failure, setFailure] = useState<unknown>();

  useEffect(() => {
    const checkWhenShown = () => {
      // A failure here is left to the next check: nobody asked for this one.
      if (document.visibilityState === 'visible') refetch().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', checkWhenShown);
    return () => document.removeEventListener('visibilitychange', checkWhenShown);
  }, [refetch]);

  const checkAgain = async () => {
    setChecking(true);
    setNothingNewAt(undefined);
    setFailure(undefined);
    try {
      await refetch();
      setNothingNewAt(new Date());
    } catch (error) {
      setFailure(error);
    } finally {
      setChecking(false);
    }
  };

  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="4" align="start">
        <PageHeading titleParts={['Request sent']} size="7">
          Request sent
        </PageHeading>
        <Text>
          If {email ? <strong>{email}</strong> : 'the email you gave'} belongs to a family, a parent can now approve you
          in <em>Parent settings</em>. Ask them to look there.{' '}
          {expiresAt ? `The request runs out on ${formatLocalDay(expiresAt)}.` : 'The request lasts 7 days.'}
        </Text>
        <Text color="gray">
          This page checks for their answer by itself.{' '}
          <span role="status">{nothingNewAt && `Nothing new yet, as of ${formatClockTime(nothingNewAt)}.`}</span>
        </Text>
        {failure !== undefined && <Alert>{describeError(failure)}</Alert>}
        <Flex gap="3" wrap="wrap">
          <Button type="button" size="3" disabled={checking} onClick={() => void checkAgain()}>
            {checking ? 'Checking…' : 'Check again'}
          </Button>
          <Button type="button" size="3" variant="soft" onClick={onChangeEmail}>
            Use a different email
          </Button>
        </Flex>
        <Button type="button" variant="ghost" onClick={onCreateInstead}>
          Set up my own family instead
        </Button>
      </Flex>
    </Card>
  );
}
