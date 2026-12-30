import { useQuery } from '@apollo/client/react';
import { Button, Flex, Text, TextField } from '@radix-ui/themes';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { focusBelowHeader, refocus } from './focus.ts';
import { formatClockTime } from './format.ts';
import { SetTimezoneDocument, SettingsGoalsDocument, SettingsTimezoneDocument } from './queries.generated.ts';
import Question from './Question.tsx';
import { apiZoneName, findPlaces, isKnownZone, type Place, placeFor, zonesFor } from './timeZones.ts';
import { Alert, ErrorAlert, Field, Loading, Panel } from './ui.tsx';
import { useCurrentMinute } from './useCurrentMinute.ts';
import { useEdit } from './useEdit.ts';
import { useFocusAfterQuestion } from './useFocusAfterQuestion.ts';
import { useHeldControl } from './useHeldControl.ts';

const MOST_MATCHES_SHOWN = 8;

const ZONES = zonesFor(Intl.supportedValuesOf('timeZone'));

const deviceZone = () => apiZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone);

// Naming every zone takes a moment on a phone, so it waits for the first search.
let everyPlace: Place[] | undefined;
const allPlaces = () => (everyPlace ??= ZONES.map((zone) => placeFor(zone, new Date())));

const cityAndName = ({ city, usualName }: Place) => (usualName ? `${city} (${usualName})` : city);

function matchCount(found: number): string {
  if (found === 0) return 'No matches. Try a large city nearby, or a region such as Europe.';
  if (found > MOST_MATCHES_SHOWN) {
    return `${found} matches, showing ${MOST_MATCHES_SHOWN}. Keep typing to see others.`;
  }
  return found === 1 ? '1 match' : `${found} matches`;
}

function Match({ place, now, onChoose }: { place: Place; now: Date; onChoose: () => void }) {
  const timeId = useId();
  return (
    <li className="zone-match">
      {/* The time is outside the button, so that a focused button is not renamed every minute. */}
      <button type="button" aria-describedby={timeId} onClick={onChoose}>
        <strong>{place.city}</strong> <span className="zone-region">{place.region}</span>
      </button>
      <span id={timeId}>{formatClockTime(now, place.zone)}</span>
    </li>
  );
}

interface PickerProps {
  saved: string;
  query: string;
  onQuery: (query: string, box: Element) => void;
}

function Picker({ saved, query, onQuery }: PickerProps) {
  const { edit, busy } = useEdit();
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const now = useCurrentMinute();
  const savedSentence = useRef<HTMLParagraphElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);

  const savedPlace = placeFor(saved, now);
  const chosen = picked ?? savedPlace.zone;
  const unsaved = chosen !== savedPlace.zone;
  const device = deviceZone();
  const offerDevice = device !== savedPlace.zone && device !== chosen && ZONES.includes(device);
  const devicePlace = offerDevice ? placeFor(device, now) : null;
  const found = query.trim() ? findPlaces(allPlaces(), query) : null;

  function choose(zone: string) {
    flushSync(() => {
      setPicked(zone);
      onQuery('', searchBox.current!);
    });
    focusBelowHeader(zone === savedPlace.zone ? savedSentence.current : saveButton.current);
  }

  const [asking, setAsking] = useState<{ from: string; to: string } | null>(null);
  if (asking && (asking.from !== savedPlace.zone || asking.to !== chosen)) setAsking(null);
  useFocusAfterQuestion(asking !== null, () =>
    saveButton.current?.disabled ? savedSentence.current : saveButton.current,
  );

  function keep() {
    setProblem(null);
    setAsking(null);
  }

  function toggleQuestion() {
    if (busy) return;
    if (asking) return keep();
    setProblem(null);
    setAsking({ from: savedPlace.zone, to: chosen });
  }

  async function save(pressed: Element | null) {
    setProblem(null);
    const change = {
      mutation: SetTimezoneDocument,
      variables: { timezone: chosen },
      refetchQueries: [SettingsTimezoneDocument, SettingsGoalsDocument],
    };
    const worked = await edit(change, setProblem);
    if (!worked) return;
    flushSync(() => setPicked((latest) => (latest === chosen ? null : latest)));
    // Gone if the page was left during the save.
    const nothingLeftToSave = saveButton.current?.disabled;
    if (nothingLeftToSave) refocus(savedSentence.current, pressed);
  }

  return (
    <Flex direction="column" gap="3">
      <Text color="gray">
        Dates (when a book was finished, and which year it counts for) are kept in this time zone. Changing it does not
        change dates already saved.
      </Text>
      <Text as="p" ref={savedSentence} tabIndex={-1} className="below-header">
        Set to {cityAndName(savedPlace)}
        {isKnownZone(savedPlace.zone) && `, now ${formatClockTime(now, savedPlace.zone)}`}
      </Text>
      {devicePlace && (
        <Flex align="center" gap="2" wrap="wrap">
          <Text size="2" color="gray">
            This device is set to {cityAndName(devicePlace)}.
          </Text>
          <Button type="button" variant="soft" disabled={busy} onClick={() => choose(devicePlace.zone)}>
            Use {devicePlace.city}
          </Button>
        </Flex>
      )}

      <div>
        <Field label="Find a time zone by city, region or name">
          <TextField.Root
            ref={searchBox}
            type="search"
            size="3"
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setAsking(null);
              onQuery(event.target.value, event.target);
            }}
          />
        </Field>
        {/* On the page even when empty, or a screen reader can miss what appears in it. */}
        <Text as="p" size="2" color="gray" role="status" className="zone-count">
          {found && matchCount(found.length)}
        </Text>
        {found && found.length > 0 && (
          <ul className="zone-matches">
            {found.slice(0, MOST_MATCHES_SHOWN).map((place) => (
              <Match key={place.zone} place={place} now={now} onChoose={() => choose(place.zone)} />
            ))}
          </ul>
        )}
      </div>

      <Flex>
        {/* `aria-disabled` while saving, as `disabled` would drop the focus before a refusal can be shown. */}
        <Button
          ref={saveButton}
          type="button"
          size="3"
          className="zone-save below-header"
          disabled={!unsaved}
          aria-expanded={asking !== null}
          aria-disabled={busy}
          data-disabled={!unsaved || busy || undefined}
          onClick={toggleQuestion}
        >
          {unsaved ? `Save time zone: ${placeFor(chosen, now).city}` : 'Save time zone'}
        </Button>
      </Flex>
      {asking && (
        <Question
          question={`Change the time zone from ${cityAndName(savedPlace)} to ${cityAndName(placeFor(chosen, now))}? Dates already saved don’t change.`}
          yes="Change it"
          no="Keep it"
          busy={busy}
          onYes={() => void save(document.activeElement)}
          onNo={keep}
        />
      )}
      {problem && <Alert>{problem}</Alert>}
    </Flex>
  );
}

/** The family's time zone: which day a finished book lands on. */
export default function TimezoneSection() {
  const { data, error, refetch } = useQuery(SettingsTimezoneDocument, { fetchPolicy: 'cache-and-network' });
  const [query, setQuery] = useState('');
  const { container, hold } = useHeldControl<HTMLDivElement>(false);

  function search(text: string, box: Element) {
    // A hold is let go when the page is next drawn, which unchanged text does not do.
    if (text !== query) hold(box);
    setQuery(text);
  }

  return (
    <div ref={container}>
      <Panel id="timezone-heading" title="Time zone">
        {error && <ErrorAlert error={error} onRetry={refetch} />}
        {!error && !data && <Loading />}
        {data && <Picker saved={data.family.timezone} query={query} onQuery={search} />}
      </Panel>
    </div>
  );
}
