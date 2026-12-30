import { useApolloClient, useQuery } from '@apollo/client/react';
import { Badge, Button, Flex, Text } from '@radix-ui/themes';
import { useRef, useState } from 'react';
import { isNotFound } from './errors.ts';
import { focusBelowHeader } from './focus.ts';
import { RemoveAdultDocument, SettingsAdultsDocument, type SettingsAdultsQuery } from './queries.generated.ts';
import Question from './Question.tsx';
import { noteMove, scrollWithinSight } from './scrollWithinSight.ts';
import { Alert, Confirmation, ErrorAlert, Loading, Panel } from './ui.tsx';
import { dropFromCache, useEdit } from './useEdit.ts';
import { useFocusWhenFewer } from './useFocusWhenFewer.ts';
import { useHeldControl } from './useHeldControl.ts';

type Adult = SettingsAdultsQuery['family']['adults'][number];

const nameOf = (adult: Adult) => adult.email ?? 'Email not known yet';

function AdultRow({
  adult,
  asking,
  busy,
  problem,
  onAsk,
  onRemove,
}: {
  adult: Adult;
  asking: boolean;
  busy: boolean;
  problem: string | undefined;
  onAsk: (pressed: Element, asking: boolean) => void;
  onRemove: () => void;
}) {
  const removeButton = useRef<HTMLButtonElement>(null);

  function keep() {
    const button = removeButton.current!;
    // Before `onAsk` holds the button where it is, or the hold would undo this scroll.
    focusBelowHeader(button);
    onAsk(button, false);
  }

  function press() {
    if (busy) return;
    if (asking) keep();
    else onAsk(removeButton.current!, true);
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
            // Not `disabled`, which would drop the focus while a removal is on its way.
            <Button
              ref={removeButton}
              type="button"
              color="red"
              variant="soft"
              ml="auto"
              className="below-header"
              aria-label={`Remove access for ${nameOf(adult)}`}
              aria-expanded={asking}
              aria-disabled={busy}
              data-disabled={busy || undefined}
              onClick={press}
            >
              Remove access
            </Button>
          )}
        </Flex>
        {asking && (
          <Question
            question={`Remove access for ${nameOf(adult)}? They can no longer see your family. Every computer or phone signed in as them loses access too, including one a child uses. No reader and no book is deleted.`}
            yes="Yes, remove access"
            no="Keep access"
            about={nameOf(adult)}
            danger
            busy={busy}
            onYes={onRemove}
            onNo={keep}
          />
        )}
        {problem && (
          <div ref={scrollWithinSight} className="below-header">
            <Alert>{problem}</Alert>
          </div>
        )}
      </Flex>
    </li>
  );
}

export default function AdultsSection() {
  const { data, error, refetch } = useQuery(SettingsAdultsDocument, { fetchPolicy: 'cache-and-network' });
  const client = useApolloClient();
  const { run, busy } = useEdit();
  const [asking, setAsking] = useState<Record<string, boolean | undefined>>({});
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});
  const [removed, setRemoved] = useState(false);
  const [goneReason, setGoneReason] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const { container, hold } = useHeldControl<HTMLDivElement>(false);
  useFocusWhenFewer(data?.family.adults.length, () => heading.current);

  const setProblemOf = (accountId: string, message?: string) =>
    setProblems((all) => ({ ...all, [accountId]: message }));

  function ask(accountId: string, pressed: Element, open: boolean) {
    // A question below moves up as this one closes, and could put its "yes" under a second press.
    if (!open && Object.keys(asking).some((id) => id !== accountId && asking[id])) noteMove();
    hold(pressed);
    setProblemOf(accountId);
    setAsking((all) => ({ ...all, [accountId]: open }));
  }

  async function remove({ id }: Adult) {
    setProblemOf(id);
    setRemoved(false);
    setGoneReason(undefined);

    let alreadyGone = false;
    let reloadFailed = false;
    let refusal: string | undefined;
    const done = await run(
      () =>
        client
          .mutate({
            mutation: RemoveAdultDocument,
            variables: { accountId: id },
            update: dropFromCache('Adult', id),
            refetchQueries: [SettingsAdultsDocument],
          })
          .catch(async (failure: unknown) => {
            if (isNotFound(failure)) {
              alreadyGone = true;
              // A reload that fails shows through the query, and the row stays.
              await refetch().catch(() => (reloadFailed = true));
            }
            throw failure;
          }),
      (message) => (refusal = message),
    );
    if (!done && (!alreadyGone || reloadFailed)) return setProblemOf(id, refusal);

    // All of them, or a row that moves up could put its "yes" under a second press.
    setAsking({});
    setProblems({});
    setRemoved(done);
    if (alreadyGone) setGoneReason(refusal);
    focusBelowHeader(heading.current);
  }

  return (
    <div ref={container}>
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
                asking={asking[adult.id] ?? false}
                busy={busy}
                problem={problems[adult.id]}
                onAsk={(pressed, open) => ask(adult.id, pressed, open)}
                onRemove={() => void remove(adult)}
              />
            ))}
          </ul>
        )}
        <Confirmation>{removed && 'Access removed'}</Confirmation>
        {goneReason && <Alert>{goneReason}</Alert>}
      </Panel>
    </div>
  );
}
