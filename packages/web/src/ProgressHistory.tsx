import { useQuery } from '@apollo/client/react';
import { Flex, Heading, Text } from '@radix-ui/themes';
import { useEffect, useId, useRef } from 'react';
import { formatDate } from './format.ts';
import { READING_PROGRESS, type ReadingProgressData } from './queries.ts';
import { ErrorAlert } from './ui.tsx';

export default function ProgressHistory({ entryId, version }: { entryId: string; version: string }) {
  // Not cached: a saved list can be from an earlier read of the book.
  const { data, error, refetch } = useQuery<ReadingProgressData>(READING_PROGRESS, {
    variables: { shelfEntryId: entryId },
    fetchPolicy: 'no-cache',
  });
  const headingId = useId();
  const askedFor = useRef(version);

  useEffect(() => {
    if (askedFor.current === version) return;
    askedFor.current = version;
    // The query's own error state shows a failure.
    void refetch().catch(() => undefined);
  }, [version, refetch]);

  const days = data?.readingProgress ?? [];
  if (!error && days.length === 0) return null;

  return (
    <Flex direction="column" gap="2">
      <Heading as="h3" size="3" id={headingId}>
        Your progress so far
      </Heading>
      {error ? (
        <ErrorAlert error={error} onRetry={refetch} />
      ) : (
        <ul className="progress-days" aria-labelledby={headingId}>
          {days.map(({ day, page, percent }) => (
            <li key={day}>
              <Text size="2">{formatDate(day)}</Text>
              <Text size="2" weight="medium">
                {page !== null ? `Page ${page}` : `${percent}%`}
              </Text>
            </li>
          ))}
        </ul>
      )}
    </Flex>
  );
}
