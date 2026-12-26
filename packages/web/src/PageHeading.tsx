import { Heading } from '@radix-ui/themes';
import { type ComponentProps, type Ref, useContext, useEffect, useImperativeHandle, useRef } from 'react';
import { PageArrivalContext } from './pageArrival.ts';

interface PageHeadingProps {
  /** What names this page in the tab and in history, most specific first; the app's name is added. */
  titleParts: (string | undefined)[];
  size: ComponentProps<typeof Heading>['size'];
  className?: string;
  ref?: Ref<HTMLHeadingElement>;
  children: string;
}

/** A page's `h1`: it names the page, and takes focus when the reader has just come to it. */
export default function PageHeading({ titleParts, size, className, ref, children }: PageHeadingProps) {
  const arrival = useContext(PageArrivalContext);
  const heading = useRef<HTMLHeadingElement>(null);
  useImperativeHandle(ref, () => heading.current!, []);

  // Runs again for a heading that stays from one page to the next.
  useEffect(() => arrival?.focusHeading(heading.current), [arrival]);

  return (
    <>
      <title>{[...titleParts, 'Family Library'].filter(Boolean).join(' · ')}</title>
      <Heading as="h1" size={size} ref={heading} tabIndex={-1} className={className}>
        {children}
      </Heading>
    </>
  );
}
