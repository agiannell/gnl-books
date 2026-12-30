import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { useApolloClient, useMutation } from '@apollo/client/react';
import { MAX_NAME_CHARACTERS, MAX_PIN_DIGITS, MIN_PIN_DIGITS, PIN_PATTERN } from '@gnl-books/limits';
import { Card, Flex, Text, TextField } from '@radix-ui/themes';
import { useState, type FormEvent } from 'react';
import PageHeading from './PageHeading.tsx';
import PinBox from './PinBox.tsx';
import { CreateFamilyDocument, MeDocument } from './queries.generated.ts';
import { describeError } from './errors.ts';
import { Alert, Field, FocusKeepingButton } from './ui.tsx';

// The server enforces all of these too; checking here only saves a round trip.
// The inputs' maxLength stops anything longer being typed, so only the lower
// bounds and the PIN's digits need checking.

/** What is wrong with the form, or undefined when it is fine to send. */
function problem(familyName: string, parentName: string, pin: string, pinAgain: string): string | undefined {
  if (!familyName.trim()) return `Family name must be 1 to ${MAX_NAME_CHARACTERS} characters.`;
  if (!parentName.trim()) return `Your name must be 1 to ${MAX_NAME_CHARACTERS} characters.`;
  if (!PIN_PATTERN.test(pin)) return `The PIN must be ${MIN_PIN_DIGITS} to ${MAX_PIN_DIGITS} digits.`;
  if (pin !== pinAgain) return 'The two PINs do not match.';
  return undefined;
}

/** First run: a signed-in adult with no family names it, and picks the parent PIN. */
export default function CreateFamily() {
  const client = useApolloClient();
  const [createFamily, { loading, error }] = useMutation(CreateFamilyDocument);
  const [familyName, setFamilyName] = useState('');
  const [parentName, setParentName] = useState('');
  const [pin, setPin] = useState('');
  const [pinAgain, setPinAgain] = useState('');
  const [invalid, setInvalid] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading) return;
    const found = problem(familyName, parentName, pin, pinAgain);
    setInvalid(found);
    if (found) return;
    try {
      await createFamily({
        variables: { familyName: familyName.trim(), parentName: parentName.trim(), pin },
        // Home reads the family from `me`; wait for it so the form never flashes back.
        refetchQueries: [MeDocument],
        awaitRefetchQueries: true,
      });
    } catch (caught) {
      // The reason is in `error` below. If another tab already made the family, just look again.
      if (CombinedGraphQLErrors.is(caught) && caught.errors.some((e) => e.extensions?.code === 'CONFLICT')) {
        await client.refetchQueries({ include: [MeDocument] });
      }
    }
  };

  return (
    <Card size="4" className="centered-card">
      <form onSubmit={(event) => void submit(event)}>
        <Flex direction="column" gap="4">
          <PageHeading titleParts={['Set up your family']} size="7">
            Welcome to Family Library
          </PageHeading>
          <Text color="gray">Keep track of what everyone in your family reads, and enjoy it together.</Text>
          <Field label="Family name">
            <TextField.Root
              size="3"
              value={familyName}
              onChange={(e) => setFamilyName(e.target.value)}
              maxLength={MAX_NAME_CHARACTERS}
              autoComplete="off"
            />
          </Field>
          <Field label="Your name">
            <TextField.Root
              size="3"
              value={parentName}
              onChange={(e) => setParentName(e.target.value)}
              maxLength={MAX_NAME_CHARACTERS}
              autoComplete="off"
            />
          </Field>
          <Text color="gray">
            The parent PIN protects parent-only actions, like deleting a profile. Choose {MIN_PIN_DIGITS} to{' '}
            {MAX_PIN_DIGITS} digits and share it only with the other adults.
          </Text>
          <Field label="Parent PIN">
            <PinBox value={pin} onChange={setPin} />
          </Field>
          <Field label="Parent PIN again">
            <PinBox value={pinAgain} onChange={setPinAgain} />
          </Field>
          {(invalid ?? error) && <Alert>{invalid ?? describeError(error)}</Alert>}
          <FocusKeepingButton type="submit" size="3" unavailable={loading}>
            {loading ? 'Creating…' : 'Create family'}
          </FocusKeepingButton>
        </Flex>
      </form>
    </Card>
  );
}
