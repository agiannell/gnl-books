import '@fontsource-variable/nunito';
import '@radix-ui/themes/styles.css';
import { ApolloProvider } from '@apollo/client/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from 'react-oidc-context';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { createApolloClient } from './apollo.ts';
import { getAccessToken, handleUnauthenticated, userManager } from './auth.ts';
import { fetchSignInSettings, setSignInSettings } from './config.ts';
import './index.css';
import { ParentSessionProvider } from './ParentSessionProvider.tsx';
import { createParentSession } from './parentSession.ts';
import { routes } from './routes.tsx';
import SettingsProblem from './SettingsProblem.tsx';

const router = createBrowserRouter(routes);
const parentSession = createParentSession();
const client = createApolloClient({
  getAccessToken,
  getParentToken: parentSession.getToken,
  onUnauthenticated: () => void handleUnauthenticated(),
  // A full load, so that nothing of the family stays in memory.
  onNoFamily: () => window.location.replace('/'),
});
const root = createRoot(document.getElementById('root')!);

function renderApp() {
  root.render(
    <StrictMode>
      <AuthProvider
        userManager={userManager()}
        // Back from the Hosted UI: drop ?code=&state= from the address bar and
        // go to the page the person was heading to when they were sent to sign in.
        onSigninCallback={(user) => {
          const returnTo = (user?.state as { returnTo?: string } | undefined)?.returnTo ?? '/';
          void router.navigate(returnTo, { replace: true });
        }}
      >
        <ApolloProvider client={client}>
          <ParentSessionProvider session={parentSession}>
            <RouterProvider router={router} />
          </ParentSessionProvider>
        </ApolloProvider>
      </AuthProvider>
    </StrictMode>,
  );
}

fetchSignInSettings().then(
  (settings) => {
    setSignInSettings(settings);
    renderApp();
  },
  (error: unknown) => {
    console.error(error);
    root.render(<SettingsProblem />);
  },
);
