import { useEffect, useState } from 'react';
import { useColorChoice } from './colorChoice.ts';

const DARK = '(prefers-color-scheme: dark)';

/** Whether the app is in dark mode: what was chosen, or else the device's setting, kept up to date. */
export function useDarkMode(): boolean {
  const choice = useColorChoice();
  const [deviceDark, setDeviceDark] = useState(() => window.matchMedia?.(DARK).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(DARK);
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setDeviceDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return choice === 'device' ? deviceDark : choice === 'dark';
}
