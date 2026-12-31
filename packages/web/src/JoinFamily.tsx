import { useApolloClient, useMutation } from '@apollo/client/react';
import { MAX_EMAIL_CHARACTERS } from '@gnl-books/limits';
import { Button, Card, Flex, Text, TextField } from '@radix-ui/themes';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import PageHeading from './PageHeading.tsx';
import { JoinRequestStatusDocument, RequestToJoinDocument } from './queries.generated.ts';
import { describeError } from './errors.ts';
import { Alert, Field, FocusKeepingButton } from './ui.tsx';

// The server checks the address again. This only catches a typo before the request is made.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Asking to join a family instead of making one: the person enters the email an adult in it signs
 * in with, and a parent there approves them in their settings. The API answers the same whether or
 * not the email belongs to a family (so nobody can use this to find out), and so does this page.
 */
export default function JoinFamily({
  initialEmail = '',
  onCreateInstead,
  onSent,
  onShowRequest,
}: {
  initialEmail?: string;
  onCreateInstead: () => void;
  onSent: (parentEmail: string, readBack: boolean) => void;
  /** Not called when they have left this form during the send: they stay where they went. */
  onShowRequest: () => void;
}) {
  const client = useApolloClient();
  const [requestToJoin, { error }] = useMutation(RequestToJoinDocument);
  const [parentEmail, setParentEmail] = useState(initialEmail);
  const [invalid, setInvalid] = useState<string>();
  const [sending, setSending] = useState(false);
  // A second press can arrive before `sending` is drawn.
  const running = useRef(false);
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (running.current) return;
    const trimmed = parentEmail.trim();
    const found = EMAIL.test(trimmed) ? undefined : 'Enter the email an adult in that family signs in with.';
    setInvalid(found);
    if (found) return;
    running.current = true;
    setSending(true);
    try {
      await requestToJoin({ variables: { parentEmail: trimmed } });
    } catch {
      // The reason is in `error` below.
      running.current = false;
      setSending(false);
      return;
    }
    // Not through the mutation's refetchQueries: a failure there would read as the request failing.
    const readBack = await client.refetchQueries({ include: [JoinRequestStatusDocument] }).then(
      () => true,
      () => false,
    );
    onSent(trimmed, readBack);
    if (onScreen.current) onShowRequest();
  };

  return (
    <Card size="4" className="centered-card">
      {/* noValidate: the browser's own email check would stop the submit with its own wording, and this page has its own. */}
      <form noValidate onSubmit={(event) => void submit(event)}>
        <Flex direction="column" gap="4">
          <PageHeading titleParts={['Join a family']} size="7">
            Join a family
          </PageHeading>
          <Text color="gray">
            Enter the email an adult in the family you want to join signs in with. A parent there will see your request
            in their settings and can approve it with their PIN.
          </Text>
          <Field label="Their sign-in email">
            <TextField.Root
              size="3"
              type="email"
              value={parentEmail}
              onChange={(e) => setParentEmail(e.target.value)}
              maxLength={MAX_EMAIL_CHARACTERS}
              autoComplete="off"
            />
          </Field>
          {(invalid ?? error) && <Alert>{invalid ?? describeError(error)}</Alert>}
          <FocusKeepingButton type="submit" size="3" unavailable={sending}>
            {sending ? 'Sending…' : 'Ask to join'}
          </FocusKeepingButton>
          <Button type="button" variant="ghost" highContrast onClick={onCreateInstead}>
            Set up my own family instead
          </Button>
        </Flex>
      </form>
    </Card>
  );
}
