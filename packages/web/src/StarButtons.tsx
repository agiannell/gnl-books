import { Button } from '@radix-ui/themes';

export default function StarButtons({ rating, onRate }: {
  rating: number | null;
  onRate: (rating: number) => void;
}) {
  return [1, 2, 3, 4, 5].map((n) => (
    <Button
      key={n}
      type="button"
      variant="ghost"
      color="amber"
      className="star-button"
      aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`}
      aria-pressed={rating === n}
      onClick={() => onRate(n)}
    >
      {n <= (rating ?? 0) ? '★' : '☆'}
    </Button>
  ));
}
