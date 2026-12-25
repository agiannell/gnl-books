export const isSessionExpired = () => false;
export const subscribeSessionExpired = () => () => {};
export const renewEndedSession = async () => 'signed-out' as const;
