import { type ReactNode, useState } from 'react';
import { AuthContext, type AuthContextProps } from 'react-oidc-context';

// Kept per tab, so a parent and a newcomer can be open side by side.
const SIGNED_OUT = 'gnl-books-demo.signed-out';

export const isSignedOut = () => sessionStorage.getItem(SIGNED_OUT) !== null;
export const signBackIn = () => sessionStorage.removeItem(SIGNED_OUT);

/** Gives the app's pages the few parts of the sign-in state they use, without Cognito. */
export function DemoAuthProvider({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(() => !isSignedOut());

  const auth = {
    isLoading: false,
    isAuthenticated: signedIn,
    async removeUser() {
      sessionStorage.setItem(SIGNED_OUT, 'yes');
      setSignedIn(false);
    },
    async signinRedirect() {
      signBackIn();
      setSignedIn(true);
    },
  } as Partial<AuthContextProps> as AuthContextProps;

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}
