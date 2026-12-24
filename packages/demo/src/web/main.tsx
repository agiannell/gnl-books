// The web app's main.tsx with a stand-in for sign-in; everything it renders is the real thing.
import '@fontsource-variable/nunito';
import '@radix-ui/themes/styles.css';
import { ApolloProvider } from '@apollo/client/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { createApolloClient } from '../../../web/src/apollo.ts';
import '../../../web/src/index.css';
import { ParentSessionProvider } from '../../../web/src/ParentSessionProvider.tsx';
import { createParentSession } from '../../../web/src/parentSession.ts';
import { routes } from '../../../web/src/routes.tsx';
import { DEMO_PEOPLE } from '../people';
import { DemoAuthProvider, isSignedOut } from './DemoAuthProvider.tsx';
import { signedInAs } from './signedInAs.ts';

const root = createRoot(document.getElementById('root')!);
let person: (typeof DEMO_PEOPLE)[keyof typeof DEMO_PEOPLE];
try {
  person = DEMO_PEOPLE[signedInAs()];
} catch (error) {
  root.render(<p>{(error as Error).message}</p>);
  throw error;
}

const router = createBrowserRouter(routes);
const parentSession = createParentSession();
const client = createApolloClient({
  getAccessToken: async () => (isSignedOut() ? undefined : person.token),
  getParentToken: parentSession.getToken,
});

root.render(
  <StrictMode>
    <DemoAuthProvider>
      <ApolloProvider client={client}>
        <ParentSessionProvider session={parentSession}>
          <RouterProvider router={router} />
        </ParentSessionProvider>
      </ApolloProvider>
    </DemoAuthProvider>
  </StrictMode>,
);
