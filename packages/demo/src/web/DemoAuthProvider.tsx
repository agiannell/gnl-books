import type { User } from 'oidc-client-ts';
import { type ReactNode, useState } from 'react';
import { AuthContext, type AuthContextProps } from 'react-oidc-context';

const SIGNED_OUT = 'gnl-books-demo.signed-out';

export const isSignedOut = () => sessionStorage.getItem(SIGNED_OUT) !== null;
export const signBackIn = () => sessionStorage.removeItem(SIGNED_OUT);

export function DemoAuthProvider({ email, children }: { email: string; children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(() => !isSignedOut());

  const auth = {
    isLoading: false,
    isAuthenticated: signedIn,
    user: signedIn ? ({ profile: { email } } as User) : null,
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
