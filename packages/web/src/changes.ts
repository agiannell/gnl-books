import { useApolloClient } from '@apollo/client/react';
import { useCallback, useSyncExternalStore } from 'react';

// Numbers the changes the reader starts, so that an offer to undo can tell it is no longer the latest.
const logs = new WeakMap<object, { latest: number; listeners: Set<() => void> }>();

function logFor(client: object) {
  const log = logs.get(client) ?? { latest: 0, listeners: new Set<() => void>() };
  logs.set(client, log);
  return log;
}

export const latestChange = (client: object): number => logFor(client).latest;

export function noteChange(client: object): number {
  const log = logFor(client);
  log.latest += 1;
  log.listeners.forEach((listener) => listener());
  return log.latest;
}

export function useLatestChange(): number {
  const client = useApolloClient();
  const subscribe = useCallback(
    (listener: () => void) => {
      const { listeners } = logFor(client);
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    [client],
  );
  return useSyncExternalStore(subscribe, () => latestChange(client));
}
