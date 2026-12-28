import { useQuery } from '@apollo/client/react';
import { Badge, Button, Flex, Heading, Separator, Strong, Text, TextField, VisuallyHidden } from '@radix-ui/themes';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { focusBelowHeader, focusWithoutScrolling } from './focus.ts';
import {
  CREATE_PROFILE,
  DELETE_PROFILE,
  EDIT_PROFILE,
  SETTINGS_PROFILES,
  type SettingsProfile,
  type SettingsProfilesData,
} from './queries.ts';
import ReaderAvatar from './ReaderAvatar.tsx';
import Question from './Question.tsx';
import { COLORS, emojiProblem } from './readerLook.ts';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { dropFromCache, type Edit, useEdit } from './useEdit.ts';
import { useFocusAfterQuestion } from './useFocusAfterQuestion.ts';
import { useOneQuestion } from './useOneQuestion.ts';

// Matches the API's limit on a name.
const MAX_NAME_CHARACTERS = 60;
const NAME_MISSING = 'Give the reader a name';

function ParentCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const noteId = useId();
  return (
    <Flex direction="column" gap="1">
      <Text as="label" size="3">
        <Flex align="center" gap="2">
          <input type="checkbox" aria-describedby={noteId} checked={checked} onChange={(e) => onChange(e.target.checked)} />
          This reader is a parent
        </Flex>
      </Text>
      <Text as="p" size="2" color="gray" id={noteId}>
        Only adds a Parent label. Anyone with the PIN can change settings.
      </Text>
    </Flex>
  );
}

function AddProfile({ edit, busy }: { edit: Edit; busy: boolean }) {
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [color, setColor] = useState('');
  const [isParent, setIsParent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setProblem(NAME_MISSING);
    const refused = emojiProblem(emoji);
    if (refused) return setProblem(refused);
    setProblem(null);
    const added = await edit({
      mutation: CREATE_PROFILE,
      variables: { input: { name: name.trim(), emoji: emoji.trim() || null, color: color || null, isParent } },
      // The "who's reading" screen reads the same `family` data, so this refresh updates it too.
      refetchQueries: [SETTINGS_PROFILES],
    });
    if (added) {
      setName('');
      setEmoji('');
      setColor('');
      setIsParent(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Flex direction="column" gap="3">
        <Heading as="h3" size="3">
          Add a reader
        </Heading>
        <Field label="Name">
          <TextField.Root size="3" value={name} maxLength={MAX_NAME_CHARACTERS} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Emoji (optional)">
          <TextField.Root size="3" value={emoji} onChange={(e) => setEmoji(e.target.value)} style={{ maxWidth: '8rem' }} />
        </Field>
        <Field label="Color">
          <select className="native" value={color} onChange={(e) => setColor(e.target.value)}>
            {COLORS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <ParentCheckbox checked={isParent} onChange={setIsParent} />
        <Flex>
          <Button type="submit" size="3" disabled={busy}>
            Add reader
          </Button>
        </Flex>
        {problem && <Alert>{problem}</Alert>}
      </Flex>
    </form>
  );
}

function EditForm({
  profile,
  edit,
  busy,
  onSaved,
  onCancel,
}: {
  profile: SettingsProfile;
  edit: Edit;
  busy: boolean;
  onSaved: (name: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(profile.name);
  const [isParent, setIsParent] = useState(profile.isParent);
  const [problem, setProblem] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  // Not a callback ref: Radix re-runs it on every render, taking the focus back from the checkbox.
  useEffect(() => focusWithoutScrolling(nameInput.current), []);

  const name = text.trim();
  const [asking, setAsking] = useState<{ from: string; to: string } | null>(null);
  if (asking && (asking.from !== profile.name || asking.to !== name)) setAsking(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  useFocusAfterQuestion(asking !== null, () => saveButton.current);

  async function save() {
    setProblem(null);
    const saved = await edit({ mutation: EDIT_PROFILE, variables: { profileId: profile.id, name, isParent } }, setProblem);
    if (saved) onSaved(name);
  }

  function keep() {
    setProblem(null);
    setAsking(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name) return setProblem(NAME_MISSING);
    if (busy) return;
    if (name === profile.name.trim()) return void save();
    if (asking) return keep();
    setProblem(null);
    setAsking({ from: profile.name, to: name });
  }

  return (
    <form onSubmit={submit}>
      <Flex direction="column" gap="2">
        <Field label={`Name for ${profile.name}`}>
          <TextField.Root
            ref={nameInput}
            size="3"
            value={text}
            maxLength={MAX_NAME_CHARACTERS}
            onChange={(event) => setText(event.target.value)}
          />
        </Field>
        <ParentCheckbox checked={isParent} onChange={setIsParent} />
        {problem && <Alert>{problem}</Alert>}
        <Flex gap="3">
          {/* Not `disabled`, which would drop the focus before a refusal can be shown. */}
          <Button ref={saveButton} type="submit" size="3" className="below-header" aria-expanded={asking !== null} aria-disabled={busy}>
            Save
          </Button>
          <Button type="button" size="3" variant="soft" color="gray" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        </Flex>
        {asking && (
          <Question
            question={`Rename ${asking.from} to ${asking.to}?`}
            yes="Rename"
            no={`Keep the name ${asking.from}`}
            busy={busy}
            onYes={() => void save()}
            onNo={keep}
          />
        )}
      </Flex>
    </form>
  );
}

function Reader({
  profile,
  onlyOne,
  confirming,
  room,
  onAsk,
  onClose,
  edit,
  busy,
}: {
  profile: SettingsProfile;
  onlyOne: boolean;
  confirming: boolean;
  room: number | undefined;
  onAsk: (pressed: Element) => void;
  onClose: () => void;
  edit: Edit;
  busy: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);

  function keep() {
    focusBelowHeader(deleteButton.current);
    onClose();
  }

  function toggleEdit() {
    setAnnouncement('');
    setEditing(!editing);
  }

  function closeEdit(message: string) {
    setEditing(false);
    setAnnouncement(message);
    editButton.current?.focus({ preventScroll: true });
  }

  const remove = async () => {
    const gone = await edit({
      mutation: DELETE_PROFILE,
      variables: { profileId: profile.id },
      update: dropFromCache('Profile', profile.id),
      refetchQueries: [SETTINGS_PROFILES],
    });
    if (gone) onClose();
  };
  return (
    <li>
      <Flex direction="column" gap="2">
        <Flex align="center" gap="3" wrap="wrap">
          <ReaderAvatar reader={profile} size="sm" />
          <Text size="4">
            <Strong>{profile.name}</Strong>
          </Text>
          {profile.isParent && (
            <Badge color="orange" variant="soft">
              Parent
            </Badge>
          )}
          <Flex gap="2" wrap="wrap" ml="auto">
            <Button
              ref={editButton}
              type="button"
              variant="soft"
              aria-label={`Edit ${profile.name}`}
              aria-expanded={editing}
              onClick={toggleEdit}
            >
              Edit
            </Button>
            <Button
              ref={deleteButton}
              type="button"
              color="red"
              variant="soft"
              className="below-header"
              disabled={onlyOne}
              aria-expanded={confirming}
              aria-disabled={busy}
              data-disabled={busy || onlyOne || undefined}
              title={onlyOne ? 'A family needs at least one reader' : undefined}
              onClick={(event) => !busy && (confirming ? keep() : onAsk(event.currentTarget))}
            >
              Delete {profile.name}
            </Button>
          </Flex>
        </Flex>
        {editing && (
          <EditForm
            profile={profile}
            edit={edit}
            busy={busy}
            onSaved={(name) => closeEdit(`Saved ${name}.`)}
            onCancel={() => closeEdit('')}
          />
        )}
        <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
        {confirming && (
          <div data-open-question>
            <Question
              question={`Delete ${profile.name} and all their books? This cannot be undone.`}
              yes={`Yes, delete ${profile.name}`}
              no={`Keep ${profile.name}`}
              busy={busy}
              danger
              onYes={() => void remove()}
              onNo={keep}
            />
          </div>
        )}
        {room !== undefined && <div style={{ height: room }} />}
      </Flex>
    </li>
  );
}

/** The family's readers: who is in the app, adding one, and removing one with all their books. */
export default function ProfilesSection() {
  const { data, error, refetch } = useQuery<SettingsProfilesData>(SETTINGS_PROFILES, { fetchPolicy: 'cache-and-network' });
  const { edit, busy, error: editError } = useEdit();
  const { asking, room, ask, close } = useOneQuestion();
  const heading = useRef<HTMLHeadingElement>(null);
  // A deleted reader takes its row and the focus with it.
  useFocusAfterQuestion(asking !== null, () => heading.current);

  if (!data) return error ? <ErrorAlert error={error} onRetry={refetch} /> : <Loading />;

  const { profiles } = data.family;
  return (
    <Panel id="profiles-heading" title="Readers" headingRef={heading}>
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      <ul className="card-list">
        {profiles.map((profile) => (
          <Reader
            key={profile.id}
            profile={profile}
            onlyOne={profiles.length === 1}
            confirming={asking === profile.id}
            room={room[profile.id]}
            onAsk={(pressed) => ask(profile.id, pressed)}
            onClose={close}
            edit={edit}
            busy={busy}
          />
        ))}
      </ul>
      {editError && <Alert>{editError}</Alert>}
      <Separator size="4" />
      <AddProfile edit={edit} busy={busy} />
    </Panel>
  );
}
