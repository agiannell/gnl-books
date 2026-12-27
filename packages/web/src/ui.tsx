import { CheckCircledIcon, ExclamationTriangleIcon } from '@radix-ui/react-icons';
import { Button, Callout, Card, Flex, Heading, Link as ThemeLink, Spinner, Text } from '@radix-ui/themes';
import { Component, type ReactNode, type Ref } from 'react';
import { Link as RouterLink, type LinkProps } from 'react-router';
import { describeError } from './errors.ts';
import { keepMarkedRow } from './useHeldPosition.ts';

/** A link inside a sentence, in the theme's colour: a router link, so it never reloads the page. */
export function TextLink(props: LinkProps) {
  return (
    <ThemeLink asChild>
      <RouterLink {...props} />
    </ThemeLink>
  );
}

/** One box on a page: a labelled region (a landmark a screen reader can jump to) with its own heading. */
export function Panel({ id, title, headingRef, children }: {
  id: string;
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <Card asChild size="3">
      <section aria-labelledby={id}>
        <Flex direction="column" gap="3">
          <Heading as="h2" size="4" id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="below-header">
            {title}
          </Heading>
          {children}
        </Flex>
      </section>
    </Card>
  );
}

/** Something went wrong, in a red box that a screen reader announces. */
export function Alert({ children }: { children: ReactNode }) {
  return (
    <Callout.Root color="red" size="1" role="alert">
      <Callout.Icon>
        <ExclamationTriangleIcon />
      </Callout.Icon>
      <Callout.Text>{children}</Callout.Text>
    </Callout.Root>
  );
}

/**
 * A failed request in plain words, with a way to try it again when there is one. A retry that fails
 * is not handled here: the query's own error state brings this alert back.
 */
export function ErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => Promise<unknown> }) {
  return (
    <Callout.Root color="red" size="1" role="alert">
      <Callout.Icon>
        <ExclamationTriangleIcon />
      </Callout.Icon>
      <Callout.Text>{describeError(error)}</Callout.Text>
      {onRetry && (
        <Flex>
          <Button type="button" variant="soft" color="red" size="1" onClick={() => void onRetry().catch(() => undefined)}>
            Try again
          </Button>
        </Flex>
      )}
    </Callout.Root>
  );
}

/** Something worked, in a green box that a screen reader announces politely. */
export function Status({ children }: { children: ReactNode }) {
  return (
    <Callout.Root color="green" size="1" role="status">
      <Callout.Icon>
        <CheckCircledIcon />
      </Callout.Icon>
      <Callout.Text>{children}</Callout.Text>
    </Callout.Root>
  );
}

export function SavedNote({ children, hidden }: { children: ReactNode; hidden?: boolean }) {
  return (
    <Callout.Root color="green" size="1" aria-hidden={hidden}>
      <Callout.Icon>
        <CheckCircledIcon />
      </Callout.Icon>
      <Callout.Text>{children}</Callout.Text>
    </Callout.Root>
  );
}

// A class, because only `getSnapshotBeforeUpdate` can measure before a message changes the page.
export class KeepsRowStill extends Component<{ said: string | null; children: ReactNode }> {
  getSnapshotBeforeUpdate(before: { said: string | null }) {
    return before.said === this.props.said ? null : keepMarkedRow();
  }

  componentDidUpdate(_props: unknown, _state: unknown, putBack: (() => void) | null) {
    putBack?.();
  }

  render() {
    return this.props.children;
  }
}

export function Confirmation({ children }: { children: string | false | null }) {
  return (
    <KeepsRowStill said={children || null}>
      {/* On the page even when empty, or a screen reader can miss what appears in it. */}
      <div role="status" className="confirmation">
        {children && <SavedNote>{children}</SavedNote>}
      </div>
    </KeepsRowStill>
  );
}

export function Problem({ children }: { children: string | null }) {
  return <KeepsRowStill said={children}>{children && <Alert>{children}</Alert>}</KeepsRowStill>;
}

/** A spinner with words, for anything still on its way. */
export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <Flex align="center" gap="2" role="status" aria-live="polite">
      <Spinner />
      <Text color="gray">{children}</Text>
    </Flex>
  );
}

/** A label above its control. The control sits inside the label, so clicking the words focuses it. */
export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <Text as="span" size="2" weight="medium">
        {label}
      </Text>
      {children}
    </label>
  );
}
