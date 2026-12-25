import { useQuery } from '@apollo/client/react';
import { GearIcon, PersonIcon, ReaderIcon } from '@radix-ui/react-icons';
import { Button, Container, Flex, IconButton, Text } from '@radix-ui/themes';
import { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from 'react-oidc-context';
import { Link, useLocation, useParams } from 'react-router';
import { logoutUrl } from './config.ts';
import { hasEndedSession } from './endedSession.ts';
import { focusWithoutScrolling } from './focus.ts';
import { FAMILY, type FamilyData, ME, type MeData, type ProfileSummary } from './queries.ts';
import { readerColor } from './readerLook.ts';

export default function AppHeader() {
  const auth = useAuth();
  if (auth.isAuthenticated || hasEndedSession(auth)) return <SignedInHeader />;
  return (
    <header className="app-header">
      <Container size="4" px="4">
        <Flex py="3">
          <Brand />
        </Flex>
      </Container>
    </header>
  );
}

function Brand({ besideReader = false }: { besideReader?: boolean }) {
  return (
    <Link to="/" className={besideReader ? 'app-brand app-brand-beside-reader' : 'app-brand'}>
      <ReaderIcon width={24} height={24} aria-hidden="true" />
      <span>Family Library</span>
    </Link>
  );
}

function useHeaderFamily({ skip }: { skip: boolean }) {
  const { profileId } = useParams();
  const familyId = useQuery<MeData>(ME, { skip }).data?.me.familyId;
  const family = useQuery<FamilyData>(FAMILY, { skip: !familyId || !profileId });
  return {
    hasFamily: Boolean(familyId),
    reader: family.data?.family.profiles.find((profile) => profile.id === profileId),
  };
}

function SignedInHeader() {
  const auth = useAuth();
  const { pathname } = useLocation();
  // False while an ended session is renewed, which also shows this header.
  const { isAuthenticated } = auth;
  const { hasFamily, reader } = useHeaderFamily({ skip: !isAuthenticated });
  const headerRef = useRef<HTMLElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setAsking(false);
  }

  // The open question makes the header tall enough to hide what the keyboard moves to in the page.
  useEffect(() => {
    if (!asking) return;
    // The Tab key, not focus: a clicked text field takes focus too, and closing then moves it from under the pointer.
    function closeForTabIntoPage({ key }: KeyboardEvent) {
      const header = headerRef.current!;
      const focused = document.activeElement;
      if (key !== 'Tab' || !focused || focused === document.body || header.contains(focused)) return;
      setAsking(false);
      // By the next frame the question is gone, so the header has its new height.
      requestAnimationFrame(() => scrollClearOf(header, focused));
    }
    document.addEventListener('keyup', closeForTabIntoPage);
    return () => document.removeEventListener('keyup', closeForTabIntoPage);
  }, [asking]);

  function staySignedIn() {
    setAsking(false);
    signOutButton.current?.focus({ preventScroll: true });
  }

  const signOut = async () => {
    // Drop the local session, then end the Hosted UI one, or the next
    // "Sign in" would sign straight back in without asking.
    await auth.removeUser();
    window.location.assign(logoutUrl(window.location.origin));
  };

  return (
    <header
      ref={headerRef}
      className="app-header"
      onKeyDown={(event) => {
        if (asking && event.key === 'Escape') staySignedIn();
      }}
    >
      <Container size="4" px="4">
        <Flex align="center" justify="between" py="3" gap="3">
          <Brand besideReader={Boolean(reader)} />
          <Flex align="center" justify="end" gap="2" flexGrow="1" minWidth="0">
            {reader && <CurrentReader reader={reader} />}
            {hasFamily && (
              <IconButton asChild variant="soft" color="gray">
                <Link to="/settings" aria-label="Settings" title="Settings">
                  <GearIcon width={18} height={18} aria-hidden="true" />
                </Link>
              </IconButton>
            )}
            <Button
              ref={signOutButton}
              type="button"
              variant="soft"
              color="gray"
              // A renewal in flight would store the session again after signing out.
              disabled={!isAuthenticated}
              aria-expanded={asking}
              onClick={() => (asking ? staySignedIn() : setAsking(true))}
            >
              Sign out
            </Button>
          </Flex>
        </Flex>
        {asking && <SignOutQuestion email={auth.user?.profile.email} onSignOut={signOut} onStay={staySignedIn} />}
      </Container>
    </header>
  );
}

function scrollClearOf(header: Element, element: Element) {
  element.scrollIntoView({ block: 'nearest' });
  const covered = header.getBoundingClientRect().bottom - element.getBoundingClientRect().top;
  // A few pixels more, for the focus ring.
  if (covered > 0) window.scrollBy(0, -(covered + 8));
}

function CurrentReader({ reader }: { reader: ProfileSummary }) {
  return (
    <Button asChild variant="soft" color="gray" highContrast>
      <Link to="/" className="header-reader" aria-label={`${reader.name} is reading. Switch reader`} title="Switch reader">
        <span className="reader-avatar reader-avatar-xs" style={readerColor(reader.color)} aria-hidden="true">
          {reader.emoji ?? <PersonIcon />}
        </span>
        <span className="header-reader-name">{reader.name}</span>
      </Link>
    </Button>
  );
}

function SignOutQuestion({ email, onSignOut, onStay }: { email?: string; onSignOut: () => Promise<void>; onStay: () => void }) {
  const questionId = useId();
  return (
    <div ref={focusWithoutScrolling} className="sign-out-question" role="group" aria-labelledby={questionId} tabIndex={-1}>
      <Text as="p" size="3" id={questionId}>
        {email && `You’re signed in as ${email}. `}Everyone using this computer will have to sign in again.
      </Text>
      <Flex gap="3" wrap="wrap">
        <Button type="button" size="3" onClick={() => void onSignOut()}>
          Sign out
        </Button>
        <Button type="button" size="3" variant="soft" color="gray" onClick={onStay}>
          Stay signed in
        </Button>
      </Flex>
    </div>
  );
}
