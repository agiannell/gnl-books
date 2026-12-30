import { useApolloClient, useFragment, useQuery } from '@apollo/client/react';
import { Button, Card, Flex, Heading, Link as ThemeLink, Text, VisuallyHidden } from '@radix-ui/themes';
import { type CSSProperties, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { confettiColor, type GoalStep } from './celebration.ts';
import { focusBelowHeader, focusClicked, focusIfLost } from './focus.ts';
import { makeMove } from './moveMade.ts';
import {
  AddToShelfDocument,
  FinishedCardRatingFragmentDoc,
  NextBooksDocument,
  type NextBooksQuery,
  RateBookDocument,
} from './queries.generated.ts';
import { idOfShelvedBook } from './shelvedBook.ts';
import { SHELF_NAMES } from './shelfMoves.ts';
import StarButtons from './StarButtons.tsx';
import { Alert, Confirmation } from './ui.tsx';
import { type InTurn, turnsFor } from './turns.ts';
import type { Celebration } from './useCelebration.ts';
import { useDarkMode } from './useDarkMode.ts';
import { useEdit, useSave } from './useEdit.ts';
import { useUndo } from './useUndo.ts';

type NextBook = NonNullable<NextBooksQuery['profile']>['shelf'][number]['book'];

const PIECES = Array.from({ length: 36 }, (_, index) => ({
  left: `${(index * 37) % 98}%`,
  animationDelay: `${(index % 9) * 60}ms`,
}));

function Confetti({ color }: { color: string | null }) {
  const dark = useDarkMode();
  const visible = confettiColor(color, dark);
  return (
    <div
      className="confetti"
      aria-hidden="true"
      style={visible ? ({ '--confetti-color': visible } as CSSProperties) : undefined}
    >
      {PIECES.map((style, index) => (
        <i key={index} style={style} />
      ))}
    </div>
  );
}

function GoalMove({ goal: { year, target, from, to, reached }, hidden }: { goal: GoalStep; hidden: boolean }) {
  const width = (count: number) => `${Math.min(100, (count / target) * 100)}%`;
  return (
    <Flex direction="column" gap="2" style={hidden ? { visibility: 'hidden' } : undefined}>
      <Text as="p" size="3" weight="bold">
        {year} goal: up from {from} to {to} of {target} {target === 1 ? 'book' : 'books'}
      </Text>
      <div className="goal-track" aria-hidden="true">
        <div className="goal-fill" style={{ '--goal-from': width(from), '--goal-to': width(to) } as CSSProperties} />
      </div>
      {reached && (
        <Text as="p" size="3" weight="bold">
          You reached your goal!
        </Text>
      )}
    </Flex>
  );
}

function CardStars({ entryId, inTurn }: { entryId: string; inTurn: InTurn }) {
  const { data, complete } = useFragment({
    fragment: FinishedCardRatingFragmentDoc,
    from: { __typename: 'ShelfEntry', id: entryId },
  });
  const { sending, saved, problem, save } = useSave<number>(inTurn);
  const questionId = useId();
  const rating = complete ? data.rating : null;

  function rate(stars: number) {
    if (sending?.value === stars) return;
    void save(stars, 'Rating saved', {
      mutation: RateBookDocument,
      variables: { shelfEntryId: entryId, rating: stars },
    });
  }

  return (
    <Flex direction="column" gap="2" role="group" aria-labelledby={questionId}>
      <Flex gap="3" align="center">
        <Text id={questionId} size="3" weight="medium">
          How was it?
        </Text>
        <Confirmation>{saved}</Confirmation>
      </Flex>
      {/* Not disabled while saving: a disabled button drops the focus. */}
      <Flex gap="1" wrap="wrap">
        <StarButtons rating={rating} onRate={rate} />
      </Flex>
      {problem && <Alert>{problem}</Alert>}
    </Flex>
  );
}

function NextBookRow({ book, profileId, inTurn }: { book: NextBook; profileId: string; inTurn: InTurn }) {
  const client = useApolloClient();
  const { run, error } = useEdit(inTurn);
  const undo = useUndo(profileId, run);
  const [started, setStarted] = useState(false);
  const link = useRef<HTMLAnchorElement>(null);
  const undoneText = useRef<HTMLSpanElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const failure = error ?? undo.problem;

  // Not a ref callback: the theme's link would run it again on every render, taking focus back.
  useEffect(() => {
    if (started) focusBelowHeader(link.current);
  }, [started]);

  useEffect(() => {
    if (undo.undone) focusIfLost(undoneText.current, undoButton.current);
    else if (undo.problem && !undo.available) focusIfLost(link.current, undoButton.current);
  }, [undo.undone, undo.problem, undo.available]);

  async function start() {
    const worked = await run(async (change) => {
      const bookId = idOfShelvedBook(book);
      const { made } = await makeMove(client, profileId, bookId, async () => {
        const { data } = await client.mutate({
          mutation: AddToShelfDocument,
          variables: { profileId, bookId, shelf: 'CURRENTLY_READING', seenRead: null },
        });
        return data!.addToShelf;
      });
      undo.offerUndo(made, change);
    });
    if (worked) setStarted(true);
  }

  return (
    <li>
      <Flex gap="3" align="center" justify="between" wrap={started ? 'wrap' : 'nowrap'} className="next-book">
        <Text size="3" className="finished-title">
          {book.title}
        </Text>
        {started ? (
          // Undo goes under the words, which are what a second press on “Start reading” finds.
          <Flex direction="column" gap="2" align="start">
            {undo.undone ? (
              <Text ref={undoneText} size="3" role="status" tabIndex={-1} className="below-header">
                Back on {SHELF_NAMES[undo.undone]}
              </Text>
            ) : (
              <Text size="3">
                On {SHELF_NAMES.CURRENTLY_READING} ·{' '}
                <ThemeLink asChild highContrast underline="always">
                  <Link ref={link} className="below-header" to={`/p/${profileId}/book/${book.id}`}>
                    Open
                    <VisuallyHidden> {book.title}</VisuallyHidden>
                  </Link>
                </ThemeLink>
              </Text>
            )}
            {undo.offered && (
              // Hidden rather than removed, so that no other book's button moves up into its place.
              <Button
                ref={undoButton}
                type="button"
                variant="soft"
                highContrast
                style={{ visibility: undo.available ? undefined : 'hidden' }}
                aria-label={`Undo starting ${book.title}`}
                aria-disabled={undo.undoing}
                data-disabled={undo.undoing || undefined}
                onClick={(event) => {
                  if (undo.undoing) return;
                  focusClicked(event);
                  void undo.undo();
                }}
              >
                Undo
              </Button>
            )}
          </Flex>
        ) : (
          <Button
            type="button"
            variant="soft"
            highContrast
            aria-label={`Start reading ${book.title}`}
            onClick={() => void start()}
          >
            Start reading
          </Button>
        )}
      </Flex>
      {failure && <Alert>{failure}</Alert>}
    </li>
  );
}

function NextBooks({ profileId, inTurn }: { profileId: string; inTurn: InTurn }) {
  const { data, error } = useQuery(NextBooksDocument, { variables: { id: profileId }, fetchPolicy: 'no-cache' });
  // Kept as first shown: a book started from here leaves Want to read, and its row must stay.
  const [shown, setShown] = useState<NextBook[] | null>(null);
  // The shelf comes newest first.
  if (shown === null && data?.profile) setShown(data.profile.shelf.slice(0, 3).map((entry) => entry.book));

  useEffect(() => {
    if (error) console.error('Could not read Want to read, so the card suggests no next book', error);
  }, [error]);

  // Room is kept before the answer, so that “Undo” and the page below rarely move when it comes.
  return (
    <div className="next-books">{shown && <Suggestions profileId={profileId} books={shown} inTurn={inTurn} />}</div>
  );
}

function Suggestions({ profileId, books, inTurn }: { profileId: string; books: NextBook[]; inTurn: InTurn }) {
  const headingId = useId();

  if (books.length === 0) {
    return (
      <Flex>
        <Button asChild variant="soft" highContrast>
          <Link to={`/p/${profileId}/search`}>Find a book</Link>
        </Button>
      </Flex>
    );
  }
  return (
    <Flex direction="column" gap="2">
      <Text id={headingId} size="3" weight="medium">
        Next from {SHELF_NAMES.TO_READ}
      </Text>
      <ul className="card-list" aria-labelledby={headingId}>
        {books.map((book) => (
          <NextBookRow key={book.id} book={book} profileId={profileId} inTurn={inTurn} />
        ))}
      </ul>
    </Flex>
  );
}

export default function FinishedCard({
  title,
  celebration,
  confirmation,
  suggestNextFor,
  onClose,
}: {
  title: string;
  celebration: Celebration;
  confirmation?: ReactNode;
  suggestNextFor?: string;
  onClose: () => void;
}) {
  const inTurn = turnsFor(useApolloClient());
  const card = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();

  useEffect(() => {
    card.current?.scrollIntoView({ block: 'nearest' });
    // A card taller than the screen can still leave its heading out of view.
    focusBelowHeader(heading.current);
  }, []);

  return (
    <Card asChild size="3" className="below-header">
      <section ref={card} aria-labelledby={headingId}>
        <Confetti color={celebration.color} />
        <Flex direction="column" gap="4" position="relative">
          <Flex gap="3" align="start" justify="between" wrap="wrap">
            <Heading
              as="h2"
              size="5"
              id={headingId}
              ref={heading}
              tabIndex={-1}
              className="below-header finished-title"
            >
              You finished <em>{title}</em>!
            </Heading>
            <Button type="button" variant="soft" color="gray" highContrast onClick={onClose}>
              Close
            </Button>
          </Flex>
          {celebration.goal && (
            // Keyed, so that the bar grows when the numbers arrive and not while they are still hidden.
            <GoalMove key={String(celebration.goalArrived)} goal={celebration.goal} hidden={!celebration.goalArrived} />
          )}
          {celebration.offerStars && <CardStars entryId={celebration.entryId} inTurn={inTurn} />}
          {suggestNextFor && <NextBooks profileId={suggestNextFor} inTurn={inTurn} />}
          {/* Last, so that it pushes no other button under a second press on “I finished it”. */}
          {confirmation}
        </Flex>
      </section>
    </Card>
  );
}
