// Stands in for the web app's auth.ts: a demo session never expires.
export const isSessionExpired = () => false;
export const subscribeSessionExpired = () => () => {};
