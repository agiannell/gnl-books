import { MagnifyingGlassIcon, PersonIcon } from '@radix-ui/react-icons';
import { Button, Card, Flex, Text, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, useRef, useState } from 'react';
import { Link } from 'react-router';
import PageHeading from './PageHeading.tsx';
import { UpdateProfileLookDocument } from './queries.generated.ts';
import ReaderAvatar from './ReaderAvatar.tsx';
import { COLORS, EMOJI_CHOICES, emojiProblem, type ProfileSummary, readerColor } from './readerLook.ts';
import { Alert, Field, FocusKeepingButton } from './ui.tsx';
import { useEdit } from './useEdit.ts';

function LookForm({
  profile,
  onSaved,
  onCancel,
}: {
  profile: ProfileSummary;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [pickedEmoji, setPickedEmoji] = useState<{ emoji: string; fromTypingBox: boolean } | null>(null);
  const [pickedColor, setPickedColor] = useState<string | null>(null);
  const emoji = pickedEmoji?.emoji ?? profile.emoji ?? '';
  const fromTypingBox = pickedEmoji?.fromTypingBox ?? (!!emoji && !EMOJI_CHOICES.some((c) => c.emoji === emoji));
  const color = pickedColor ?? profile.color ?? '';
  const [problem, setProblem] = useState<string | null>(null);
  const { edit, busy } = useEdit();

  const chosen = emoji.trim();
  // The API takes colors beyond this list, and saving a new emoji must not lose one.
  const colors =
    !profile.color || COLORS.some((c) => c.value === profile.color)
      ? COLORS
      : [...COLORS, { value: profile.color, label: 'Current color' }];

  const choose = (picked: string) => setPickedEmoji({ emoji: picked, fromTypingBox: false });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const refused = emojiProblem(chosen);
    if (refused) return setProblem(refused);
    setProblem(null);
    const saved = await edit(
      {
        mutation: UpdateProfileLookDocument,
        variables: { profileId: profile.id, emoji: chosen || null, color: color || null },
      },
      setProblem,
    );
    if (saved) onSaved();
  }

  return (
    <Card size="2" className="look-panel">
      <form aria-label="Change my look" onSubmit={(event) => void save(event)}>
        <Flex direction="column" gap="3">
          <div className="emoji-grid" role="group" aria-label="Emoji">
            <button type="button" className="emoji-choice" aria-pressed={!chosen} onClick={() => choose('')}>
              <Text size="2">None</Text>
            </button>
            {EMOJI_CHOICES.map((choice) => (
              <button
                key={choice.emoji}
                type="button"
                className="emoji-choice"
                aria-label={choice.name}
                title={choice.name}
                aria-pressed={chosen === choice.emoji}
                onClick={() => choose(choice.emoji)}
              >
                {choice.emoji}
              </button>
            ))}
          </div>
          {/* Side by side, so the buttons stay on a phone's screen without scrolling. */}
          <Flex gap="3" align="end">
            <Field label="Other emoji">
              <TextField.Root
                size="3"
                value={fromTypingBox ? emoji : ''}
                onChange={(event) => setPickedEmoji({ emoji: event.target.value, fromTypingBox: true })}
                style={{ width: '7rem' }}
              />
            </Field>
            <div style={{ flex: 1 }}>
              <Field label="Color">
                <select className="native" value={color} onChange={(event) => setPickedColor(event.target.value)}>
                  {colors.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Flex>
          {/* Above the buttons, so it is on screen when they are at the bottom edge. */}
          {problem && <Alert>{problem}</Alert>}
          <Flex gap="3" align="center">
            <span
              className="reader-avatar reader-avatar-sm look-preview"
              role="img"
              aria-label={`Preview: ${chosen || 'none'}`}
              style={readerColor(color)}
            >
              {chosen || <PersonIcon />}
            </span>
            <FocusKeepingButton type="submit" size="3" unavailable={busy}>
              Save
            </FocusKeepingButton>
            <FocusKeepingButton
              type="button"
              size="3"
              variant="soft"
              color="gray"
              unavailable={busy}
              onClick={onCancel}
            >
              Cancel
            </FocusKeepingButton>
          </Flex>
        </Flex>
      </form>
    </Card>
  );
}

export default function ReaderHeader({ profile }: { profile: ProfileSummary }) {
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const openButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLDivElement>(null);

  function toggle() {
    setAnnouncement('');
    setOpen(!open);
  }

  function close(message: string) {
    setOpen(false);
    setAnnouncement(message);
    openButton.current?.focus({ preventScroll: true });
    // Not left to `focus()`, to which what the sticky header covers still counts as on screen.
    title.current?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <Flex direction="column" gap="3">
      <Flex align="center" justify="between" gap="4" wrap="wrap">
        <div ref={title} className="page-title">
          <ReaderAvatar reader={profile} />
          <Flex direction="column" align="start" gap="1">
            <PageHeading titleParts={[profile.name]} size={{ initial: '7', sm: '8' }}>
              {profile.name}
            </PageHeading>
            <Button
              ref={openButton}
              type="button"
              variant="ghost"
              size="2"
              highContrast
              aria-expanded={open}
              onClick={toggle}
            >
              Change my look
            </Button>
          </Flex>
        </div>
        <Button asChild size="3">
          <Link to={`/p/${profile.id}/search`}>
            <MagnifyingGlassIcon aria-hidden="true" />
            Find a book
          </Link>
        </Button>
      </Flex>
      {open && (
        <LookForm profile={profile} onSaved={() => close('Your new look is saved.')} onCancel={() => close('')} />
      )}
      {/* Not `role="status"`: the goal below already has the page's one. */}
      <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
    </Flex>
  );
}
