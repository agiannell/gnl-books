import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import demoPage from '../../demo/index.html?raw';
import page from '../index.html?raw';
import earlyColors from '../public/early-colors.js?raw';
import ColorChooser from '../src/ColorChooser.tsx';
import { chooseColors, PAGE_COLORS } from '../src/colorChoice.ts';
import { confettiColor } from '../src/celebration.ts';
import { AppTheme } from '../src/theme.tsx';
import { useDarkMode } from '../src/useDarkMode.ts';

const KEY = 'family-library-colors';

function deviceIs(mode: 'light' | 'dark') {
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  vi.stubGlobal('matchMedia', () => ({
    matches: mode === 'dark',
    addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
  }));
  return {
    changesTo(next: 'light' | 'dark') {
      act(() => listeners.forEach((listener) => listener({ matches: next === 'dark' } as MediaQueryListEvent)));
    },
  };
}

function blockStorage() {
  const refuse = () => {
    throw new DOMException('blocked', 'SecurityError');
  };
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
}

function anotherTabStores(value: string | null) {
  if (value === null) localStorage.clear();
  else localStorage.setItem(KEY, value);
  act(() => void window.dispatchEvent(new StorageEvent('storage', { key: value === null ? null : KEY })));
}

const showApp = () =>
  render(
    <AppTheme>
      <ColorChooser />
    </AppTheme>,
  );

const themeMode = (container: HTMLElement) =>
  container.querySelector('.radix-themes')!.classList.contains('dark') ? 'dark' : 'light';

const pageColors = () => ({
  scheme: document.documentElement.style.colorScheme,
  background: document.documentElement.style.backgroundColor,
  browserBar: document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
});

const colorsOf = (mode: 'light' | 'dark') => ({
  scheme: mode,
  background: PAGE_COLORS[mode],
  browserBar: PAGE_COLORS[mode],
});

const runEarlyFile = () => new Function(earlyColors)();

const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });

beforeEach(() => {
  document.head.innerHTML = '<meta name="theme-color">';
});

afterEach(() => {
  vi.unstubAllGlobals();
  chooseColors('device');
  localStorage.clear();
  document.documentElement.removeAttribute('style');
});

const CASES = [
  { stored: null, device: 'light', shown: 'light' },
  { stored: null, device: 'dark', shown: 'dark' },
  { stored: 'device', device: 'light', shown: 'light' },
  { stored: 'device', device: 'dark', shown: 'dark' },
  { stored: 'light', device: 'light', shown: 'light' },
  { stored: 'light', device: 'dark', shown: 'light' },
  { stored: 'dark', device: 'light', shown: 'dark' },
  { stored: 'dark', device: 'dark', shown: 'dark' },
  { stored: 'purple', device: 'light', shown: 'light' },
  { stored: 'purple', device: 'dark', shown: 'dark' },
] as const;

describe.each(CASES)('with $stored stored on a $device device', ({ stored, device, shown }) => {
  function arrange() {
    deviceIs(device);
    if (stored) localStorage.setItem(KEY, stored);
  }

  it(`the app is ${shown}`, () => {
    arrange();
    const { container } = showApp();
    expect(themeMode(container)).toBe(shown);
    expect(pageColors()).toEqual(colorsOf(shown));
  });

  it(`the early file paints the page ${shown}`, () => {
    arrange();
    runEarlyFile();
    expect(pageColors()).toEqual(colorsOf(shown));
  });
});

describe('with storage blocked', () => {
  it('the early file follows the device', () => {
    deviceIs('dark');
    blockStorage();
    runEarlyFile();
    expect(pageColors()).toEqual(colorsOf('dark'));
  });

  it('a choice still works', async () => {
    deviceIs('light');
    blockStorage();
    const { container } = showApp();
    await userEvent.click(radio('Dark'));
    expect(themeMode(container)).toBe('dark');
    expect(radio('Dark').checked).toBe(true);
  });
});

it('a choice still works when storage is full', async () => {
  deviceIs('light');
  localStorage.setItem(KEY, 'light');
  const { container } = showApp();
  vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  await userEvent.click(radio('Dark'));
  expect(themeMode(container)).toBe('dark');
});

describe('the Colors choice', () => {
  it('is a named group that starts at the device’s setting', () => {
    deviceIs('light');
    showApp();
    expect(screen.getByRole('group', { name: 'Colors' })).toBeTruthy();
    expect(radio('Same as this device').checked).toBe(true);
  });

  it('changes the look at once', async () => {
    deviceIs('light');
    const { container } = showApp();
    await userEvent.click(radio('Dark'));
    expect(themeMode(container)).toBe('dark');
    expect(pageColors()).toEqual(colorsOf('dark'));
  });

  it('is remembered as one word', async () => {
    deviceIs('light');
    showApp();
    await userEvent.click(radio('Dark'));
    expect(localStorage.getItem(KEY)).toBe('dark');
  });

  it('can go back to following the device', async () => {
    deviceIs('light');
    localStorage.setItem(KEY, 'dark');
    const { container } = showApp();
    await userEvent.click(radio('Same as this device'));
    expect(themeMode(container)).toBe('light');
  });

  it('follows a change on the device when set to it', () => {
    const device = deviceIs('light');
    const { container } = showApp();
    device.changesTo('dark');
    expect(themeMode(container)).toBe('dark');
    expect(pageColors()).toEqual(colorsOf('dark'));
  });

  it('ignores a change on the device when light was chosen', () => {
    const device = deviceIs('light');
    localStorage.setItem(KEY, 'light');
    const { container } = showApp();
    device.changesTo('dark');
    expect(themeMode(container)).toBe('light');
  });

  it('follows a choice made in another tab', () => {
    deviceIs('light');
    const { container } = showApp();
    anotherTabStores('dark');
    expect(themeMode(container)).toBe('dark');
    expect(radio('Dark').checked).toBe(true);
  });

  it('follows another tab clearing storage', () => {
    deviceIs('light');
    localStorage.setItem(KEY, 'dark');
    const { container } = showApp();
    anotherTabStores(null);
    expect(themeMode(container)).toBe('light');
  });
});

it('the confetti is judged against the chosen mode, not the device’s', () => {
  deviceIs('light');
  localStorage.setItem(KEY, 'dark');
  function Probe() {
    return <p>{confettiColor('#111111', useDarkMode()) ?? 'theme colors'}</p>;
  }
  render(<Probe />);
  expect(screen.getByText('theme colors')).toBeTruthy();
});

describe.each([
  ['the app’s page', page],
  ['the demo’s page', demoPage],
])('%s', (_, html) => {
  it('loads the early file in its head, as a plain script', () => {
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain('<script src="/early-colors.js"></script>');
  });

  it('has the browser bar’s tag before the early file that colors it', () => {
    const tag = html.indexOf('<meta name="theme-color" />');
    expect(tag).toBeGreaterThan(-1);
    expect(tag).toBeLessThan(html.indexOf('<script src="/early-colors.js">'));
  });
});

describe('the page colors', () => {
  // Vitest empties imported stylesheets, so read the files; tests always run from the repo root.
  const sandColors = readFileSync('node_modules/@radix-ui/themes/tokens/colors/sand.css', 'utf8');
  const sand = (selector: string, step: number) =>
    sandColors.slice(sandColors.indexOf(selector)).match(new RegExp(`--sand-${step}: (#\\w+);`))![1];

  it('are the theme’s sand 2 in light and sand 1 in dark', () => {
    expect(PAGE_COLORS).toEqual({ light: sand(':root', 2), dark: sand('.dark', 1) });
  });

  it('match the stylesheet, which gives the light page sand 2 and leaves dark to the theme', () => {
    const styles = readFileSync('packages/web/src/index.css', 'utf8');
    expect(styles.match(/--color-background:[^;]*;/g)).toEqual(['--color-background: var(--sand-2);']);
  });
});
