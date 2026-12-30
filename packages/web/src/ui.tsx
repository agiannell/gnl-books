import { CheckCircledIcon, ExclamationTriangleIcon } from '@radix-ui/react-icons';
import { Button, Callout, Card, Flex, Heading, Link as ThemeLink, Spinner, Text } from '@radix-ui/themes';
import type { ComponentProps, ReactNode, Ref } from 'react';
import { Link as RouterLink, type LinkProps } from 'react-router';
import { describeError } from './errors.ts';

// Not `disabled`, which takes the focus of whoever just pressed it, so a refusal finds them nowhere.
export function FocusKeepingButton({
  unavailable,
  answersPress,
  disabled,
  onClick,
  ...button
}: ComponentProps<typeof Button> & {
  unavailable: boolean;
  /** Looks unavailable, but a press still says what is wrong. */
  answersPress?: boolean;
}) {
  return (
    <Button
      {...button}
      disabled={disabled}
      aria-disabled={unavailable}
      data-disabled={unavailable || disabled || undefined}
      onClick={(event) => {
        // Preventing the default stops a submit too, by Enter in a field included.
        if (unavailable && !answersPress) return event.preventDefault();
        onClick?.(event);
      }}
    />
  );
}

/** A link inside a sentence, in the theme's colour: a router link, so it never reloads the page. */
export function TextLink(props: LinkProps) {
  return (
    <ThemeLink asChild highContrast underline="always">
      <RouterLink {...props} />
    </ThemeLink>
  );
}

/** One box on a page: a labelled region (a landmark a screen reader can jump to) with its own heading. */
export function Panel({
  id,
  title,
  headingRef,
  children,
}: {
  id: string;
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <Card asChild size="3">
      <section aria-labelledby={id}>
        <Flex direction="column" gap="3" className="panel">
          <Heading
            as="h2"
            size="4"
            id={id}
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className="below-header"
          >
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
    <Callout.Root color="red" highContrast size="1" role="alert">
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
    <Callout.Root color="red" highContrast size="1" role="alert">
      <Callout.Icon>
        <ExclamationTriangleIcon />
      </Callout.Icon>
      <Callout.Text>{describeError(error)}</Callout.Text>
      {onRetry && (
        <Flex>
          <Button
            type="button"
            variant="soft"
            color="red"
            size="1"
            onClick={() => void onRetry().catch(() => undefined)}
          >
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

/**
 * One line saying a change worked. `reserved` keeps its height while empty; `silent` is for where
 * something else announces the same words.
 */
export function Confirmation({
  children,
  reserved,
  silent,
  wraps,
}: {
  children: string | false | null;
  reserved?: boolean;
  silent?: boolean;
  wraps?: boolean;
}) {
  return (
    // On the page even when empty, or a screen reader can miss what appears in it.
    <div
      role={silent ? undefined : 'status'}
      aria-hidden={silent}
      className={['confirmation', reserved && 'reserved-line', wraps && 'wraps'].filter(Boolean).join(' ')}
    >
      {children ? (
        <>
          <CheckCircledIcon aria-hidden="true" />
          {children}
        </>
      ) : null}
    </div>
  );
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
