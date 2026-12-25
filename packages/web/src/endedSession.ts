import type { AuthContextProps } from 'react-oidc-context';

/** A stored session that counts as signed out only until it is renewed. */
export const hasEndedSession = ({ isLoading, isAuthenticated, error, user }: AuthContextProps) =>
  !isLoading && !isAuthenticated && !error &&Boolean(user?.refresh_token);
