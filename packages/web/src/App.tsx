import { Container } from '@radix-ui/themes';
import { Outlet, ScrollRestoration } from 'react-router';
import AppHeader from './AppHeader.tsx';
import AuthGate from './AuthGate.tsx';
import { PageArrivalContext, usePageArrival } from './pageArrival.ts';
import { AppTheme } from './theme.tsx';

/** The frame every page sits in: a header, and the page behind the sign-in gate. */
export default function App() {
  const arrival = usePageArrival();

  return (
    <AppTheme>
      <AppHeader />
      <main>
        <Container size="4" px="4" py="5">
          <PageArrivalContext value={arrival}>
            <AuthGate>
              <Outlet />
            </AuthGate>
          </PageArrivalContext>
        </Container>
      </main>
      <ScrollRestoration />
    </AppTheme>
  );
}
