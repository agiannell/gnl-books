import { useApolloClient, useQuery } from '@apollo/client/react';
import { Button, Flex, Text } from '@radix-ui/themes';
import { useRef, useState } from 'react';
import { isNotFound } from './errors.ts';
import { focusBelowHeader } from './focus.ts';
import { formatLocalDay } from './format.ts';
import {
  ApproveJoinRequestDocument,
  DenyJoinRequestDocument,
  SettingsAdultsDocument,
  SettingsJoinRequestsDocument,
} from './queries.generated.ts';
import type { SettingsJoinRequestsQuery } from './queries.generated.ts';
import Question from './Question.tsx';
import { scrollWithinSight } from './scrollWithinSight.ts';
import { Alert, Confirmation, ErrorAlert, Loading, Panel } from './ui.tsx';
import { dropFromCache, useEdit } from './useEdit.ts';
import { useFocusWhenFewer } from './useFocusWhenFewer.ts';
import { useHeldControl } from './useHeldControl.ts';

type JoinRequest = SettingsJoinRequestsQuery['family']['joinRequests'][number];
type Choice = 'approve' | 'deny';

const ANSWERS = {
  approve: {
    mutation: ApproveJoinRequestDocument,
    question: (email: string) =>
      `Let ${email} into your family? They will see every reader’s books, ratings and reviews, and can add and change books.`,
    yes: 'Yes, let them in',
    no: 'Not yet',
    done: (email: string) => `${email} is in your family`,
  },
  deny: {
    mutation: DenyJoinRequestDocument,
    question: (email: string) =>
      `Deny the request from ${email}? They will be told, and can ask to join your family again after a week.`,
    yes: 'Yes, deny',
    no: 'Keep the request',
    done: () => 'Request denied',
  },
};

const goneText = (email: string) =>
  `The request from ${email} is no longer there. It may have been answered already, or have run out.`;

function RequestRow({
  request,
  asking,
  busy,
  problem,
  onAsk,
  onAnswer,
}: {
  request: JoinRequest;
  asking: Choice | undefined;
  busy: boolean;
  problem: string | undefined;
  onAsk: (pressed: Element, choice: Choice | undefined) => void;
  onAnswer: (choice: Choice) => void;
}) {
  const approveButton = useRef<HTMLButtonElement>(null);
  const denyButton = useRef<HTMLButtonElement>(null);
  const buttons = { approve: approveButton, deny: denyButton };

  function keep(choice: Choice) {
    const button = buttons[choice].current!;
    // Before `onAsk` holds the button where it is, or the hold would undo this scroll.
    focusBelowHeader(button);
    onAsk(button, undefined);
  }

  const press = (choice: Choice) => {
    if (busy) return;
    if (asking === choice) keep(choice);
    else onAsk(buttons[choice].current!, choice);
  };

  // Not `disabled`, which would drop the focus while an answer is on its way.
  const buttonProps = (choice: Choice) => ({
    ref: buttons[choice],
    type: 'button' as const,
    size: '3' as const,
    className: 'below-header',
    'aria-expanded': asking === choice,
    'aria-disabled': busy,
    'data-disabled': busy || undefined,
    onClick: () => press(choice),
  });

  return (
    <li>
      <Flex direction="column" gap="2">
        <Flex align="center" justify="between" gap="3" wrap="wrap">
          <Flex direction="column">
            <Text weight="medium" className="adult-email">
              {request.email}
            </Text>
            <Text size="2" color="gray">
              Asked on {formatLocalDay(request.requestedAt)}. Runs out on {formatLocalDay(request.expiresAt)}
            </Text>
          </Flex>
          <Flex gap="2">
            <Button {...buttonProps('approve')} aria-label={`Approve ${request.email}`}>
              Approve
            </Button>
            <Button {...buttonProps('deny')} variant="soft" color="gray" aria-label={`Deny ${request.email}`}>
              Deny
            </Button>
          </Flex>
        </Flex>
        {asking && (
          <Question
            key={asking}
            question={ANSWERS[asking].question(request.email)}
            yes={ANSWERS[asking].yes}
            no={ANSWERS[asking].no}
            about={request.email}
            busy={busy}
            onYes={() => onAnswer(asking)}
            onNo={() => keep(asking)}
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

/**
 * People who signed up and asked to join this family. Approving one makes them an adult of the
 * family, with the same access to every reader's books, so it says so.
 */
export default function JoinRequestsSection() {
  const { data, error, refetch } = useQuery(SettingsJoinRequestsDocument, {
    fetchPolicy: 'cache-and-network',
  });
  const client = useApolloClient();
  const { run, busy } = useEdit();
  const [asking, setAsking] = useState<Record<string, Choice | undefined>>({});
  const [problems, setProblems] = useState<Record<string, string | undefined>>({});
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { container, hold } = useHeldControl<HTMLDivElement>(false);
  useFocusWhenFewer(data?.family.joinRequests.length, () => heading.current);

  const setProblemOf = (requestId: string, message?: string) =>
    setProblems((all) => ({ ...all, [requestId]: message }));

  function ask(requestId: string, pressed: Element, choice: Choice | undefined) {
    hold(pressed);
    setProblemOf(requestId);
    setAsking((all) => ({ ...all, [requestId]: choice }));
  }

  async function answer({ id, email }: JoinRequest, choice: Choice) {
    const { mutation, done } = ANSWERS[choice];
    setProblemOf(id);
    setConfirmation(null);
    setGone(null);

    let alreadyGone = false;
    let reloadFailed = false;
    const worked = await run(
      () =>
        client
          .mutate({
            mutation,
            variables: { requestId: id },
            update: dropFromCache('JoinRequest', id),
            refetchQueries: [SettingsJoinRequestsDocument, SettingsAdultsDocument],
          })
          .catch(async (failure: unknown) => {
            if (!isNotFound(failure)) throw failure;
            alreadyGone = true;
            // A reload that fails shows through the query, and the row stays.
            await refetch().catch(() => (reloadFailed = true));
          }),
      (message) => setProblemOf(id, message),
    );
    if (!worked || reloadFailed) return;

    // All of them, or a row that moves up could put its "yes" under a second press.
    setAsking({});
    setProblems({});
    if (alreadyGone) setGone(goneText(email));
    else setConfirmation(done(email));
    focusBelowHeader(heading.current);
  }

  const requests = data?.family.joinRequests ?? [];
  return (
    <div ref={container}>
      <Panel id="join-requests-heading" title="Join requests" headingRef={heading}>
        <Text color="gray">
          Someone who signs up can ask to join your family by entering a parent’s email. Only approve people you know:
          they will see every reader’s books and ratings.
        </Text>
        {error && <ErrorAlert error={error} onRetry={refetch} />}
        {!error && !data && <Loading />}
        {data && requests.length === 0 && <Text color="gray">No one is waiting to join.</Text>}
        {requests.length > 0 && (
          <ul className="card-list">
            {requests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                asking={asking[request.id]}
                busy={busy}
                problem={problems[request.id]}
                onAsk={(pressed, choice) => ask(request.id, pressed, choice)}
                onAnswer={(choice) => void answer(request, choice)}
              />
            ))}
          </ul>
        )}
        <Confirmation wraps>{confirmation}</Confirmation>
        {gone && <Alert>{gone}</Alert>}
      </Panel>
    </div>
  );
}
