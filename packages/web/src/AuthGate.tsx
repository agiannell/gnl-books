import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from 'react-oidc-context';
import { useLocation } from 'react-router';
import { isSessionExpired, type Renewal, renewEndedSession, subscribeSessionExpired } from './auth.ts';
import { hasEndedSession } from './endedSession.ts';
import { SESSION_EXPIRED } from './errors.ts';
import PageHeading from './PageHeading.tsx';
import { Alert, Loading } from './ui.tsx';

/** Shows its children only to a signed-in user; everyone else gets a way to sign in. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();
  const expired = useSyncExternalStore(subscribeSessionExpired, isSessionExpired);

  const ended = hasEndedSession(auth);
  const [renewal, setRenewal] = useState<Renewal>();
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (ended && !renewal) void renewEndedSession().then(setRenewal);
  }, [ended, renewal]);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setRenewal(await renewEndedSession());
    setRetrying(false);
  }

  // Remember where the person was going; the sign-in callback returns them there.
  const signIn = () => auth.signinRedirect({ state: { returnTo: location.pathname + location.search } });

  if (auth.isLoading) return <Loading>Signing in…</Loading>;
  if (auth.isAuthenticated) return children;
  if (ended && renewal !== 'signed-out') {
    if (!renewal) return <Loading>Signing in…</Loading>;
    // Also 'renewed': a token that arrives already ended must not be renewed in a loop.
    return <Unreachable retrying={retrying} onRetry={() => void retry()} onSignIn={() => void signIn()} />;
  }

  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="4" align="start">
        <PageHeading titleParts={['Sign in']} size="6">
          {expired ? SESSION_EXPIRED : 'Welcome back'}
        </PageHeading>
        {/* The refused renew behind an expiry is already explained by the heading. */}
        {auth.error && !(expired && auth.error.source === 'renewSilent') && (
          <Alert>Sign-in failed: {auth.error.message}</Alert>
        )}
        <Text size="3">Sign in to see your family’s library.</Text>
        {!expired && (
          <Text size="2" color="gray">
            New here? You can create an account on the next page, then set up your own family or ask a parent to let you
            join theirs.
          </Text>
        )}
        <Button type="button" size="3" onClick={() => void signIn()}>
          Sign in
        </Button>
      </Flex>
    </Card>
  );
}

function Unreachable({
  retrying,
  onRetry,
  onSignIn,
}: {
  retrying: boolean;
  onRetry: () => void;
  onSignIn: () => void;
}) {
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="4" align="start">
        <PageHeading titleParts={['Couldn’t reach sign-in']} size="6">
          Couldn’t reach sign-in
        </PageHeading>
        <Text size="3" role="alert">
          {retrying ? 'Trying again…' : 'Check your connection.'}
        </Text>
        <Flex gap="3" wrap="wrap">
          {/* Not `disabled`, which would drop the focus. */}
          <Button
            type="button"
            size="3"
            aria-disabled={retrying}
            data-disabled={retrying || undefined}
            onClick={onRetry}
          >
            Try again
          </Button>
          <Button type="button" size="3" variant="soft" color="gray" onClick={onSignIn}>
            Sign in again
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}
