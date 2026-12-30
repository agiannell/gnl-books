import { MAX_EMOJI_CHARACTERS } from '@gnl-books/limits';
import type { CSSProperties } from 'react';
import type { FamilyQuery } from './queries.generated.ts';

/** A reader, as the picker and the profile page show them. `color` is `#rrggbb` (the API refuses any other shape), so it is safe in a style. */
export type ProfileSummary = FamilyQuery['family']['profiles'][number];

// The API only accepts `#rrggbb` for a color, so it is safe to put in a style.
export const readerColor = (color: string | null) =>
  color ? ({ '--reader-color': color } as CSSProperties) : undefined;

export function emojiProblem(emoji: string): string | null {
  // Counted in code points, as the API does: one emoji can be several UTF-16 units, so maxLength would be wrong.
  if (Array.from(emoji.trim()).length <= MAX_EMOJI_CHARACTERS) return null;
  return `Emoji must be at most ${MAX_EMOJI_CHARACTERS} characters`;
}

// The API takes any `#rrggbb`. None means no colored border.
export const COLORS = [
  { value: '', label: 'No color' },
  { value: '#d64545', label: 'Red' },
  { value: '#e8833a', label: 'Orange' },
  { value: '#d9a520', label: 'Yellow' },
  { value: '#3f9d55', label: 'Green' },
  { value: '#3366cc', label: 'Blue' },
  { value: '#8a5cc2', label: 'Purple' },
  { value: '#d6579a', label: 'Pink' },
];

export const EMOJI_CHOICES = [
  { emoji: '🐶', name: 'Dog' },
  { emoji: '🐱', name: 'Cat' },
  { emoji: '🦊', name: 'Fox' },
  { emoji: '🐻', name: 'Bear' },
  { emoji: '🐼', name: 'Panda' },
  { emoji: '🦁', name: 'Lion' },
  { emoji: '🐸', name: 'Frog' },
  { emoji: '🐵', name: 'Monkey' },
  { emoji: '🦉', name: 'Owl' },
  { emoji: '🐢', name: 'Turtle' },
  { emoji: '🐙', name: 'Octopus' },
  { emoji: '🦋', name: 'Butterfly' },
  { emoji: '🦖', name: 'T. rex' },
  { emoji: '🐬', name: 'Dolphin' },
  { emoji: '🌿', name: 'Leaves' },
  { emoji: '🌻', name: 'Sunflower' },
  { emoji: '🌈', name: 'Rainbow' },
  { emoji: '⭐', name: 'Star' },
  { emoji: '🌙', name: 'Moon' },
  { emoji: '🚀', name: 'Rocket' },
  { emoji: '🪐', name: 'Planet' },
  { emoji: '⚽', name: 'Soccer ball' },
  { emoji: '🏀', name: 'Basketball' },
  { emoji: '⚾', name: 'Baseball' },
  { emoji: '🎾', name: 'Tennis ball' },
  { emoji: '🚲', name: 'Bicycle' },
  { emoji: '🎸', name: 'Guitar' },
  { emoji: '🎹', name: 'Piano keys' },
  { emoji: '🥁', name: 'Drum' },
  { emoji: '🎧', name: 'Headphones' },
  { emoji: '🎨', name: 'Paint palette' },
  { emoji: '🍎', name: 'Apple' },
  { emoji: '🍓', name: 'Strawberry' },
  { emoji: '🍕', name: 'Pizza' },
  { emoji: '❤️', name: 'Red heart' },
  { emoji: '🔷', name: 'Blue diamond' },
  { emoji: '⚡', name: 'Lightning bolt' },
  { emoji: '📚', name: 'Books' },
  { emoji: '⛵', name: 'Sailboat' },
];
