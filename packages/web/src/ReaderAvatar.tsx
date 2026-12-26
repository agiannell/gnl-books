import { PersonIcon } from '@radix-ui/react-icons';
import type { ProfileSummary } from './queries.ts';
import { readerColor } from './readerLook.ts';

// Hidden from screen readers because the name is always beside it.
export default function ReaderAvatar({ reader, size }: { reader: ProfileSummary; size?: 'sm' | 'xs' }) {
  return (
    <span
      className={size ? `reader-avatar reader-avatar-${size}` : 'reader-avatar'}
      style={readerColor(reader.color)}
      aria-hidden="true"
    >
      {reader.emoji ?? (size ? <PersonIcon /> : <PersonIcon width={28} height={28} />)}
    </span>
  );
}
