export const COVER_ORIGIN = 'https://assets.hardcover.app';

export function isCoverAddress(address: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(address);
  } catch {
    return false;
  }
  return parsed.origin === COVER_ORIGIN && parsed.username === '' && parsed.password === '';
}
