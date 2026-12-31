import { useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import CreateFamily from './CreateFamily.tsx';
import { focusWithoutRing } from './focus.ts';
import JoinFamily from './JoinFamily.tsx';
import PageHeading from './PageHeading.tsx';
import RequestSent from './RequestSent.tsx';
import { JoinRequestStatusDocument } from './queries.generated.ts';
import { Loading } from './ui.tsx';

// Call the returned function along with the state change that swaps the page's heading.
function useFocusNextHeading() {
  const due = useRef(false);
  useLayoutEffect(() => {
    if (!due.current) return;
    due.current = false;
    if (document.activeElement === document.body) focusWithoutRing(document.querySelector('h1')!);
  });
  return useCallback(() => void (due.current = true), []);
}

/**
 * A signed-in user with no family: they set one up, or ask a parent of an existing one to let them
 * in. Setting one up comes first, because that is what almost everyone signing in here wants. Someone
 * whose request is still open, or was turned down, is told so first.
 */
export default function NoFamily() {
  // The form they picked; null shows whatever their request calls for.
  const [chosen, setChosen] = useState<'join' | 'create' | null>(null);
  const [sentTo, setSentTo] = useState<string>();
  // A request just went in but could not be read back, so what was read before says nothing about it.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const confirm = useCallback(() => setUnconfirmed(false), []);
  const focusNextHeading = useFocusNextHeading();
  // A failed lookup is treated as no request: it must never stand between someone and setting up a family.
  const { data, loading } = useQuery(JoinRequestStatusDocument, {
    fetchPolicy: 'cache-and-network',
  });

  // Only the first lookup: after a failed one, a later read would take away the form they are in.
  const [looked, setLooked] = useState(false);
  if (!looked && !loading) setLooked(true);
  if (!looked && loading && !data) return <Loading />;

  const expiresAt = data?.joinRequestExpiresAt ?? null;
  const waiting = expiresAt !== null || unconfirmed;

  if (chosen === null && data?.joinRequestDenied && !unconfirmed) {
    return (
      <Card size="4" className="centered-card">
        <Flex direction="column" gap="4" align="start">
          <PageHeading titleParts={['Request declined']} size="7">
            Request declined
          </PageHeading>
          <Text>A parent of that family declined your request to join.</Text>
          <Text color="gray">
            You can ask that family again after a week. Until then, you can ask another family, or set up a family of
            your own.
          </Text>
          <Flex gap="3" wrap="wrap">
            <Button type="button" size="3" onClick={() => setChosen('join')}>
              Ask another family
            </Button>
            <Button type="button" size="3" variant="soft" highContrast onClick={() => setChosen('create')}>
              Set up my own family
            </Button>
          </Flex>
        </Flex>
      </Card>
    );
  }

  if (chosen === 'join') {
    return (
      <JoinFamily
        initialEmail={sentTo}
        onCreateInstead={() => setChosen('create')}
        onSent={(parentEmail, readBack) => {
          setSentTo(parentEmail);
          setUnconfirmed(!readBack);
        }}
        onShowRequest={() => {
          focusNextHeading();
          setChosen(null);
        }}
      />
    );
  }

  if (chosen === null && waiting) {
    return (
      <RequestSent
        email={sentTo}
        expiresAt={expiresAt}
        onChecked={confirm}
        onChangeEmail={() => {
          focusNextHeading();
          setChosen('join');
        }}
        onCreateInstead={() => setChosen('create')}
      />
    );
  }

  return (
    <Flex direction="column" gap="4" align="center">
      <CreateFamily />
      <Button type="button" variant="ghost" highContrast onClick={() => setChosen(waiting ? null : 'join')}>
        Join someone else’s family instead
      </Button>
    </Flex>
  );
}
