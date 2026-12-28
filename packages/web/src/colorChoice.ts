import { useSyncExternalStore } from 'react';

export type ColorChoice = 'device' | 'light' | 'dark';

// public/early-colors.js repeats the key, the colors and the rule, to paint before the app loads.
const STORAGE_KEY = 'family-library-colors';
export const PAGE_COLORS = { light: '#f9f9f8', dark: '#111110' };

const listeners = new Set<() => void>();
let unstored: ColorChoice | null = null;

function readColorChoice(): ColorChoice {
  if (unstored) return unstored;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'device';
  } catch {
    return 'device';
  }
}

export function chooseColors(choice: ColorChoice) {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
    unstored = null;
  } catch {
    // Blocked or full storage: the choice lasts as long as the page.
    unstored = choice;
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  function onStorage({ key }: StorageEvent) {
    if (key !== STORAGE_KEY && key !== null) return;
    unstored = null;
    listener();
  }
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export const useColorChoice = () => useSyncExternalStore(subscribe, readColorChoice);

/** Colors what lies outside the theme: overscroll, the window's scroll bar and the browser's bar. */
export function paintPage(dark: boolean) {
  const mode = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = mode;
  document.documentElement.style.backgroundColor = PAGE_COLORS[mode];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PAGE_COLORS[mode]);
}
