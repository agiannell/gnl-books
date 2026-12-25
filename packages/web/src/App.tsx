import { Container } from '@radix-ui/themes';
import { useLayoutEffect } from 'react';
import { Outlet, useLocation, useNavigationType } from 'react-router';
import AppHeader from './AppHeader.tsx';
import AuthGate from './AuthGate.tsx';
import { AppTheme } from './theme.tsx';

/** The frame every page sits in: a header, and the page behind the sign-in gate. */
export default function App() {
  const { key } = useLocation();
  const navigationType = useNavigationType();

  // A saved page is drawn at once, so it would open as far down as the last one was scrolled.
  useLayoutEffect(() => {
    // Back and Forward are the browser's to place.
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [key, navigationType]);

  return (
    <AppTheme>
      <AppHeader />
      <main>
        <Container size="4" px="4" py="5">
          <AuthGate>
            <Outlet />
          </AuthGate>
        </Container>
      </main>
    </AppTheme>
  );
}
