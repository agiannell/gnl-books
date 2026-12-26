import { Text } from '@radix-ui/themes';

export default function PageProgress({ page, pageCount, as, size }: {
  page: number;
  pageCount: number | null;
  as: 'p' | 'div';
  size: '2' | '3';
}) {
  return (
    <>
      <Text as={as} size={size}>
        {pageCount ? `Page ${page} of ${pageCount}` : `Page ${page}`}
      </Text>
      {/* The words above say it; the bar is only for the eye. */}
      {pageCount ? <progress aria-hidden="true" value={Math.min(page, pageCount)} max={pageCount} /> : null}
    </>
  );
}
