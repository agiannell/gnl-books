import { useApolloClient, useQuery } from '@apollo/client/react';
import { Badge, Button, Flex, Text } from '@radix-ui/themes';
import { useId, useRef, useState } from 'react';
import { isNotFound } from './errors.ts';
import { focusBelowHeader } from './focus.ts';
import { type Adult, REMOVE_ADULT, SETTINGS_ADULTS, type SettingsAdultsData } from './queries.ts';
import { Alert, Confirmation, ErrorAlert, Loading, Panel } from './ui.tsx';
import { dropFromCache, useEdit } from './useEdit.ts';

const nameOf = (adult: Adult) => adult.email ?? 'Email not known yet';

function AdultRow({
  adult,
  asking,
  setAsking,
  onRemove,
  busy,
}: {
  adult: Adult;
  asking: boolean;
  setAsking: (asking: boolean) => void;
  onRemove: () => void;
  busy: boolean;
}) {
  const removeButton = useRef<HTMLButtonElement>(null);
  const questionId = useId();

  function keep() {
    setAsking(false);
    removeButton.current?.focus({ preventScroll: true });
  }

  return (
    <li>
      <Flex direction="column" gap="2">
        <Flex align="center" gap="3" wrap="wrap">
          <Text weight="medium" className="adult-email">
            {nameOf(adult)}
          </Text>
          {adult.isYou ? (
            <Badge variant="soft">You</Badge>
          ) : (
            <Button
              ref={removeButton}
              type="button"
              color="red"
              variant="soft"
              ml="auto"
              aria-label={`Remove access for ${nameOf(adult)}`}
              aria-expanded={asking}
              onClick={() => (asking ? keep() : setAsking(true))}
            >
              Remove access
            </Button>
          )}
        </Flex>
        {asking && (
          <div ref={focusBelowHeader} className="below-header" role="group" aria-labelledby={questionId} tabIndex={-1}>
            <Flex direction="column" gap="3" align="start">
              <Text as="p" color="red" id={questionId} className="adult-email">
                Remove access for {nameOf(adult)}? They can no longer see your family. Every computer or phone signed in
                as them loses access too, including one a child uses. No reader and no book is deleted.
              </Text>
              <Flex gap="3" wrap="wrap">
                {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
                <Button type="button" color="red" size="3" aria-disabled={busy} onClick={onRemove}>
                  Yes, remove access
                </Button>
                <Button type="button" variant="soft" color="gray" size="3" disabled={busy} onClick={keep}>
                  Keep access
                </Button>
              </Flex>
            </Flex>
          </div>
        )}
      </Flex>
    </li>
  );
}

export default function AdultsSection() {
  const { data, error, refetch } = useQuery<SettingsAdultsData>(SETTINGS_ADULTS, { fetchPolicy: 'cache-and-network' });
  const client = useApolloClient();
  const { run, busy, error: editError } = useEdit();
  const [asking, setAsking] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  async function remove(adult: Adult) {
    setRemoved(false);
    let alreadyGone = false;
    const done = await run(() =>
      client
        .mutate({
          mutation: REMOVE_ADULT,
          variables: { accountId: adult.id },
          update: dropFromCache('Adult', adult.id),
          refetchQueries: [SETTINGS_ADULTS],
        })
        .catch((failure: unknown) => {
          alreadyGone = isNotFound(failure);
          throw failure;
        }),
    );
    if (!done && !alreadyGone) return;
    // A reload that fails shows through the query, and the row stays.
    if (alreadyGone && !(await refetch().then(() => true, () => false))) return;
    setAsking(null);
    setRemoved(done);
    focusBelowHeader(heading.current);
  }

  return (
    <Panel id="adults-heading" title="Adults who can sign in" headingRef={heading}>
      <Text color="gray">Readers are separate: removing an adult here doesn’t remove a reader or any books.</Text>
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      {!error && !data && <Loading />}
      {data && (
        <ul className="card-list">
          {data.family.adults.map((adult) => (
            <AdultRow
              key={adult.id}
              adult={adult}
              asking={asking === adult.id}
              setAsking={(open) => setAsking(open ? adult.id : null)}
              onRemove={() => void remove(adult)}
              busy={busy}
            />
          ))}
        </ul>
      )}
      <Confirmation>{removed && 'Access removed'}</Confirmation>
      {editError && <Alert>{editError}</Alert>}
    </Panel>
  );
}
