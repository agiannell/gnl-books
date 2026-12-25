import { Button, Card, Flex, Heading, Text } from '@radix-ui/themes';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from 'react-oidc-context';
import { useLocation } from 'react-router';
import { isSessionExpired, type Renewal, renewEndedSession, subscribeSessionExpired } from './auth.ts';
import { hasEndedSession } from './endedSession.ts';
import { SESSION_EXPIRED } from './errors.ts';
import { Alert, Loading } from './ui.tsx';

/** Shows its children only to a signed-in user; everyone else gets a way to sign in. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();
  const expired = useSyncExternalStore(subscribeSessionExpired, isSessionExpired);

  const ended = hasEndedSession(auth);
  const [renewal, setRenewal] = useState<Renewal>();
  useEffect(() => {
    if (ended && !renewal) void renewEndedSession().then(setRenewal);
  }, [ended, renewal]);

  if (auth.isLoading) return <Loading>Signing in…</Loading>;
  if (auth.isAuthenticated) return children;
  if (ended && renewal !== 'signed-out') {
    if (renewal !== 'unreachable') return <Loading>Signing in…</Loading>;
    return <Unreachable onRetry={() => setRenewal(undefined)} />;
  }

  // Remember where the person was going; the sign-in callback returns them there.
  const signIn = () => auth.signinRedirect({ state: { returnTo: location.pathname + location.search } });
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="4" align="start">
        <Heading as="h1" size="6">
          {expired ? SESSION_EXPIRED : 'Welcome back'}
        </Heading>
        {/* The refused renew behind an expiry is already explained by the heading. */}
        {auth.error && !(expired && auth.error.source === 'renewSilent') && (
          <Alert>Sign-in failed: {auth.error.message}</Alert>
        )}
        <Text size="3">Sign in to see your family’s library.</Text>
        {!expired && (
          <Text size="2" color="gray">
            New here? Choose “Sign up” on the next page. You can set up your own family, or ask a parent to let you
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

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <Card size="4" className="centered-card">
      <Flex direction="column" gap="4" align="start">
        <Heading as="h1" size="6">
          Couldn’t reach sign-in
        </Heading>
        <Text size="3">Check your connection and try again. You’re still signed in.</Text>
        <Button type="button" size="3" onClick={onRetry}>
          Try again
        </Button>
      </Flex>
    </Card>
  );
}
