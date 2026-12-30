import { Text } from '@radix-ui/themes';

export default function PageProgress({
  page,
  percent = null,
  pageCount,
  as,
  size,
}: {
  page: number | null;
  percent?: number | null;
  pageCount: number | null;
  as: 'p' | 'div';
  size: '2' | '3';
}) {
  if (page === null && percent === null) return null;

  // Rounded down, so 100% means the last page; the count can be edited to less than the page reached.
  const ofPageCount = page !== null && pageCount ? Math.min(100, Math.floor((page * 100) / pageCount)) : null;
  let words = `${percent}%`;
  if (page !== null) words = pageCount ? `Page ${page} of ${pageCount} (${ofPageCount}%)` : `Page ${page}`;

  let bar: { value: number; max: number } | null = null;
  if (page === null) bar = { value: percent!, max: 100 };
  else if (pageCount) bar = { value: Math.min(page, pageCount), max: pageCount };

  return (
    <>
      <Text as={as} size={size}>
        {words}
      </Text>
      {/* The words above say it; the bar is only for the eye. */}
      {bar && <progress aria-hidden="true" {...bar} />}
    </>
  );
}
