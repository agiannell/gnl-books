import { LockClosedIcon, LockOpen1Icon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Text } from '@radix-ui/themes';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { focusWithoutRing } from './focus.ts';
import PageHeading from './PageHeading.tsx';
import { useParentSession } from './ParentSessionProvider.tsx';
import PinForm from './PinForm.tsx';

/**
 * Shows its children only to an unlocked parent; everyone else gets the PIN form. The
 * lock is the only thing between a child at a signed-in computer and the parent-only actions
 * (the API checks it too), so it asks again whenever the unlock runs out.
 */
export default function ParentGate({ children }: { children: ReactNode }) {
  const { unlocked, lock } = useParentSession();
  const shown = useRef<HTMLDivElement>(null);
  const wasUnlocked = useRef(unlocked);

  useLayoutEffect(() => {
    if (wasUnlocked.current === unlocked) return;
    wasUnlocked.current = unlocked;
    // Focus that went with the old view is on the body; anywhere else is where they chose to be.
    if (document.activeElement !== document.body) return;
    focusWithoutRing(shown.current!.querySelector('h1')!);
    window.scrollTo(0, 0);
  }, [unlocked]);

  if (unlocked) {
    return (
      <Flex ref={shown} direction="column" gap="5">
        <Flex justify="end">
          <Button type="button" variant="soft" color="gray" onClick={lock}>
            <LockClosedIcon aria-hidden="true" />
            Lock
          </Button>
        </Flex>
        {children}
      </Flex>
    );
  }

  return (
    <Card ref={shown} size="4" className="centered-card">
      <Flex direction="column" gap="4" align="stretch">
        <Flex align="center" gap="3">
          <LockOpen1Icon width={28} height={28} color="var(--accent-9)" aria-hidden="true" />
          <PageHeading titleParts={['Parents only']} size="6">
            Parents only
          </PageHeading>
        </Flex>
        <Text color="gray">Enter the parent PIN to change settings.</Text>
        <PinForm />
      </Flex>
    </Card>
  );
}
