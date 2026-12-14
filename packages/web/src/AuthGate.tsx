import { Button, Card, Flex, Heading, Text } from '@radix-ui/themes';
import { useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from 'react-oidc-context';
import { useLocation } from 'react-router';
import { isSessionExpired, subscribeSessionExpired } from './auth.ts';
import { SESSION_EXPIRED } from './errors.ts';
import { Alert, Loading } from './ui.tsx';

/** Shows its children only to a signed-in user; everyone else gets a way to sign in. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const location = useLocation();
  const expired = useSyncExternalStore(subscribeSessionExpired, isSessionExpired);

  if (auth.isLoading) return <Loading>Signing in…</Loading>;
  if (auth.isAuthenticated) return children;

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
