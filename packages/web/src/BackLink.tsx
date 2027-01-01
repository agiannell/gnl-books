import { ArrowLeftIcon } from '@radix-ui/react-icons';
import { Link as ThemeLink } from '@radix-ui/themes';
import { Link, type LinkProps } from 'react-router';

/** The way back, first on a page: a plain link, so that it works on a page opened from its address. */
export default function BackLink({ to, children }: { to: LinkProps['to']; children: string }) {
  return (
    <ThemeLink asChild color="gray" weight="medium" underline="hover">
      <Link to={to} className="back-link">
        <ArrowLeftIcon aria-hidden="true" />
        {children}
      </Link>
    </ThemeLink>
  );
}
