import { Text } from '@radix-ui/themes';

export default function YearAndPages({
  releaseYear,
  pages,
  as,
  size,
}: {
  releaseYear: number | null;
  pages: number | null;
  as: 'p' | 'div';
  size: '2' | '3';
}) {
  return (
    (releaseYear || pages) && (
      <Text as={as} size={size} color="gray">
        {[releaseYear, pages && `${pages} pages`].filter(Boolean).join(' · ')}
      </Text>
    )
  );
}
