import { Container } from '@radix-ui/themes';
import type { RouteObject } from 'react-router';
import App from './App.tsx';
import BookPage from './BookPage.tsx';
import EditBookPage from './EditBookPage.tsx';
import Home from './Home.tsx';
import ManualAddPage from './ManualAddPage.tsx';
import NotFound from './NotFound.tsx';
import ProfilePage from './ProfilePage.tsx';
import RouteError from './RouteError.tsx';
import SearchPage from './SearchPage.tsx';
import SettingsPage from './SettingsPage.tsx';
import { AppTheme } from './theme.tsx';

// Only the route definitions: no router is created here, so a test can build the
// same tree with `createMemoryRouter(routes)`, and main.tsx makes the browser one.
// Every page, the not-found one included, sits inside App and so behind the sign-in gate.
// A page that crashes shows RouteError inside the frame; the root one is for the frame itself failing.
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <App />,
    errorElement: (
      <AppTheme>
        <Container size="4" px="4" py="5">
          <RouteError />
        </Container>
      </AppTheme>
    ),
    children: [
      {
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Home /> },
          { path: 'p/:profileId', element: <ProfilePage /> },
          { path: 'settings', element: <SettingsPage /> },
          { path: 'p/:profileId/book/:bookId', element: <BookPage /> },
          { path: 'p/:profileId/book/:bookId/edit', element: <EditBookPage /> },
          { path: 'p/:profileId/search', element: <SearchPage /> },
          { path: 'p/:profileId/add', element: <ManualAddPage /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
];
