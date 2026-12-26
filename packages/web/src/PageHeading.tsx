import { Heading } from '@radix-ui/themes';
import { type ComponentProps, type Ref, useContext, useEffect, useImperativeHandle, useRef } from 'react';
import { PageArrivalContext } from './pageArrival.ts';

interface PageHeadingProps {
  /** Most specific first; the app's name is added. */
  titleParts: (string | undefined)[];
  size: ComponentProps<typeof Heading>['size'];
  className?: string;
  ref?: Ref<HTMLHeadingElement>;
  children: string;
}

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
