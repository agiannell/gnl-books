import type { AuthContextProps } from 'react-oidc-context';

export const hasEndedSession = ({ isLoading, isAuthenticated, error, user }: AuthContextProps) =>
  !isLoading && !isAuthenticated && !error && Boolean(user?.refresh_token);
