import type { GoalSummary } from './GoalProgress.tsx';
import type { ShelfName } from './shelfMoves.ts';

export function isJustFinished(saved: { shelf: ShelfName; dateRead: string | null }, today: string): boolean {
  // No finish date is in the future, so this still holds if midnight passed since `today` was read.
  return saved.shelf === 'READ' && saved.dateRead !== null && saved.dateRead >= today;
}

export interface GoalStep {
  year: number;
  target: number;
  from: number;
  to: number;
  reached: boolean;
}

export function goalStep(before: GoalSummary, after: GoalSummary | null): GoalStep | null {
  if (!after || after.year !== before.year || after.booksRead <= before.booksRead) return null;

  const { year, target, booksRead: to } = after;
  return { year, target, from: before.booksRead, to, reached: before.booksRead < target && to >= target };
}

const CARD_BACKGROUNDS = { light: '#ffffff', dark: '#191918' };
const LEAST_VISIBLE_CONTRAST = 1.5;

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function confettiColor(color: string | null, dark: boolean): string | null {
  if (!color) return null;
  const [lighter, darker] = [luminance(color), luminance(CARD_BACKGROUNDS[dark ? 'dark' : 'light'])].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (lighter + 0.05) / (darker + 0.05) >= LEAST_VISIBLE_CONTRAST ? color : null;
}
