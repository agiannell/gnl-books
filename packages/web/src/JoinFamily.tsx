import { useApolloClient, useMutation } from '@apollo/client/react';
import { Button, Card, Flex, Text, TextField } from '@radix-ui/themes';
import { useState, type FormEvent } from 'react';
import PageHeading from './PageHeading.tsx';
import { JOIN_REQUEST_DENIED, ME, REQUEST_TO_JOIN } from './queries.ts';
import { describeError } from './errors.ts';
import { Alert, Field } from './ui.tsx';

// The server checks the address again. This only catches a typo before the request is made.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Asking to join a family instead of making one: the person enters the email of a parent in it, and
 * that parent approves them in their settings. The API answers the same whether or not the email
 * belongs to a family (so nobody can use this to find out), and so does this page.
 */
export default function JoinFamily({
  onCreateInstead,
  onAsked,
}: {
  onCreateInstead: () => void;
  /** Called once a request has gone in, so a notice about an earlier, declined one stops applying. */
  onAsked: () => void;
}) {
  const client = useApolloClient();
  const [requestToJoin, { loading, error }] = useMutation(REQUEST_TO_JOIN);
  const [parentEmail, setParentEmail] = useState('');
  const [invalid, setInvalid] = useState<string>();
  const [sent, setSent] = useState(false);
  const [checking, setChecking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = parentEmail.trim();
    const found = EMAIL.test(trimmed) ? undefined : 'Enter the email address of a parent in that family.';
    setInvalid(found);
    if (found) return;
    try {
      // A new request replaces a declined one, so the notice about it must be read again, not kept.
      await requestToJoin({
        variables: { parentEmail: trimmed },
        refetchQueries: [JOIN_REQUEST_DENIED],
        awaitRefetchQueries: true,
      });
      onAsked();
      setSent(true);
    } catch {
      // The reason is in `error` below.
    }
  };

  // Home reads the family from `me`: once a parent has approved, it shows the family instead of this page.
  // If a parent declined instead, the denied flag turns on and NoFamily says so.
  const checkAgain = async () => {
    setChecking(true);
    try {
      await client.refetchQueries({ include: [ME, JOIN_REQUEST_DENIED] });
    } finally {
      setChecking(false);
    }
  };

  if (sent) {
    return (
      <Card size="4" className="centered-card">
        <Flex direction="column" gap="4" align="start">
          <PageHeading titleParts={['Request sent']} size="7">
            Request sent
          </PageHeading>
          <Text>
            If <strong>{parentEmail.trim()}</strong> belongs to a family, a parent can now approve you in{' '}
            <em>Parent settings</em>. Ask them to look there. The request lasts 7 days.
          </Text>
          <Text color="gray">Once they have approved you, check again to see the family.</Text>
          <Flex gap="3" wrap="wrap">
            <Button type="button" size="3" disabled={checking} onClick={() => void checkAgain()}>
              {checking ? 'Checking…' : 'Check again'}
            </Button>
            <Button type="button" size="3" variant="soft" onClick={() => setSent(false)}>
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

  return (
    <Card size="4" className="centered-card">
      {/* noValidate: the browser's own email check would stop the submit with its own wording, and this page has its own. */}
      <form noValidate onSubmit={(event) => void submit(event)}>
        <Flex direction="column" gap="4">
          <PageHeading titleParts={['Join a family']} size="7">
            Join a family
          </PageHeading>
          <Text color="gray">
            Enter the email address of a parent in the family you want to join. They will see your request in their
            settings and can approve it with their PIN.
          </Text>
          <Field label="Parent’s email">
            <TextField.Root
              size="3"
              type="email"
              value={parentEmail}
              onChange={(e) => setParentEmail(e.target.value)}
              maxLength={254}
              autoComplete="off"
            />
          </Field>
          {(invalid ?? error) && <Alert>{invalid ?? describeError(error)}</Alert>}
          <Button type="submit" size="3" disabled={loading}>
            {loading ? 'Sending…' : 'Ask to join'}
          </Button>
          <Button type="button" variant="ghost" onClick={onCreateInstead}>
            Set up my own family instead
          </Button>
        </Flex>
      </form>
    </Card>
  );
}
