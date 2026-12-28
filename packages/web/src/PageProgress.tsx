import { Text } from '@radix-ui/themes';

export default function PageProgress({ page, pageCount, as, size }: {
  page: number;
  pageCount: number | null;
  as: 'p' | 'div';
  size: '2' | '3';
}) {
  // Rounded down, so 100% means the last page; the count can be edited to less than the page reached.
  const percent = pageCount ? Math.min(100, Math.floor((page * 100) / pageCount)) : null;
  return (
    <>
      <Text as={as} size={size}>
        {pageCount ? `Page ${page} of ${pageCount} (${percent}%)` : `Page ${page}`}
      </Text>
      {/* The words above say it; the bar is only for the eye. */}
      {pageCount ? <progress aria-hidden="true" value={Math.min(page, pageCount)} max={pageCount} /> : null}
    </>
  );
}
