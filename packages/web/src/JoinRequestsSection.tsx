import { useQuery } from '@apollo/client/react';
import { Button, Flex, Text } from '@radix-ui/themes';
import { formatLocalDay } from './format.ts';
import {
  APPROVE_JOIN_REQUEST,
  DENY_JOIN_REQUEST,
  SETTINGS_ADULTS,
  SETTINGS_JOIN_REQUESTS,
  type SettingsJoinRequestsData,
} from './queries.ts';
import { Alert, ErrorAlert, Loading, Panel } from './ui.tsx';
import { dropFromCache, useEdit } from './useEdit.ts';

/**
 * People who signed up and asked to join this family. Approving one makes them an adult of the
 * family, with the same access to every reader's books, so it says so.
 */
export default function JoinRequestsSection() {
  const { data, error, refetch } = useQuery<SettingsJoinRequestsData>(SETTINGS_JOIN_REQUESTS, {
    fetchPolicy: 'cache-and-network',
  });
  const { edit, busy, error: editError } = useEdit();

  const answer = (mutation: typeof APPROVE_JOIN_REQUEST, requestId: string) =>
    void edit({
      mutation,
      variables: { requestId },
      update: dropFromCache('JoinRequest', requestId),
      refetchQueries: [SETTINGS_JOIN_REQUESTS, SETTINGS_ADULTS],
    });

  const requests = data?.family.joinRequests ?? [];
  return (
    <Panel id="join-requests-heading" title="Join requests">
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
            <li key={request.id}>
              <Flex align="center" justify="between" gap="3" wrap="wrap">
                <Flex direction="column">
                  <Text weight="medium">{request.email}</Text>
                  <Text size="2" color="gray">
                    Asked on {formatLocalDay(request.requestedAt)}. Runs out on {formatLocalDay(request.expiresAt)}
                  </Text>
                </Flex>
                <Flex gap="2">
                  <Button
                    type="button"
                    size="3"
                    disabled={busy}
                    aria-label={`Approve ${request.email}`}
                    onClick={() => answer(APPROVE_JOIN_REQUEST, request.id)}
                  >
                    Approve
                  </Button>
                  <Button
                    type="button"
                    size="3"
                    variant="soft"
                    color="gray"
                    disabled={busy}
                    aria-label={`Deny ${request.email}`}
                    onClick={() => answer(DENY_JOIN_REQUEST, request.id)}
                  >
                    Deny
                  </Button>
                </Flex>
              </Flex>
            </li>
          ))}
        </ul>
      )}
      {editError && <Alert>{editError}</Alert>}
    </Panel>
  );
}
