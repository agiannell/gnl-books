import { useApolloClient } from '@apollo/client/react';
import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { useCallback, useEffect, useState } from 'react';
import PageHeading from './PageHeading.tsx';
import { JoinRequestStatusDocument } from './queries.generated.ts';
import { describeError } from './errors.ts';
import { formatClockTime, formatLocalDay } from './format.ts';
import { Alert, FocusKeepingButton } from './ui.tsx';

const CHECK_EVERY_MS = 30_000;

// What a check brings back is not read for display here: it goes to the cache, where NoFamily and Home see it.
export default function RequestSent({
  email,
  expiresAt,
  onChecked,
  onAnswered,
  onChangeEmail,
  onCreateInstead,
}: {
  /** Only known until a reload: it is not stored for an email that may belong to nobody. */
  email: string | undefined;
  expiresAt: string | null;
  onChecked: () => void;
  /** Only for a check they asked for, with the heading that was on screen when they did. */
  onAnswered: (heading: Element | null) => void;
  onChangeEmail: () => void;
  onCreateInstead: () => void;
}) {
  const client = useApolloClient();
  const [checking, setChecking] = useState(false);
  const [nothingNewAt, setNothingNewAt] = useState<Date>();
  const [failure, setFailure] = useState<unknown>();

  const check = useCallback(async () => {
    const ask = () => client.query({ query: JoinRequestStatusDocument, fetchPolicy: 'network-only' });
    let { data } = await ask();
    // The two join fields are looked up apart, so a denial made in between reads as neither.
    if (data && !data.joinRequestExpiresAt && !data.joinRequestDenied) ({ data } = await ask());
    setFailure(undefined);
    onChecked();
    const stillWaiting = data?.joinRequestExpiresAt && !data.joinRequestDenied;
    return !stillWaiting;
  }, [client, onChecked]);

  useEffect(() => {
    const checkIfShown = () => {
      // A failure here is left to the next check: nobody asked for this one.
      if (document.visibilityState === 'visible') check().catch(() => undefined);
    };
    const timer = setInterval(checkIfShown, CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', checkIfShown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', checkIfShown);
    };
  }, [check]);

  const checkAgain = async () => {
    setChecking(true);
    setNothingNewAt(undefined);
    setFailure(undefined);
    const heading = document.querySelector('h1');
    try {
      if (await check()) {
        // Apollo tells the page about an answer on a timer, so it is drawn only after one.
        await new Promise((drawn) => setTimeout(drawn));
        onAnswered(heading);
      }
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
          <FocusKeepingButton type="button" size="3" unavailable={checking} onClick={() => void checkAgain()}>
            {checking ? 'Checking…' : 'Check again'}
          </FocusKeepingButton>
          <Button type="button" size="3" variant="soft" highContrast onClick={onChangeEmail}>
            Use a different email
          </Button>
        </Flex>
        <Button type="button" variant="ghost" highContrast onClick={onCreateInstead}>
          Set up my own family instead
        </Button>
      </Flex>
    </Card>
  );
}
