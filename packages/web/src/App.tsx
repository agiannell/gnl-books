import { Container } from '@radix-ui/themes';
import { Outlet } from 'react-router';
import AppHeader from './AppHeader.tsx';
import AuthGate from './AuthGate.tsx';
import { AppTheme } from './theme.tsx';

/** The frame every page sits in: a header, and the page behind the sign-in gate. */
export default function App() {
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
