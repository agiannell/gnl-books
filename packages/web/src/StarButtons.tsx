import { MAX_RATING, MIN_RATING } from '@gnl-books/limits';
import { Button } from '@radix-ui/themes';

const RATINGS = Array.from({ length: MAX_RATING - MIN_RATING + 1 }, (_, index) => MIN_RATING + index);

export default function StarButtons({ rating, onRate }: {
  rating: number | null;
  onRate: (rating: number) => void;
}) {
  return RATINGS.map((n) => (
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
