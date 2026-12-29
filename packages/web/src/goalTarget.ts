import { MAX_GOAL_TARGET } from '@gnl-books/limits';

export const TARGET_RULE = `The goal must be a whole number from 1 to ${MAX_GOAL_TARGET}`;

export function parseTarget(text: string): number | null {
  const target = text.trim();
  return /^\d+$/.test(target) && Number(target) >= 1 && Number(target) <= MAX_GOAL_TARGET ? Number(target) : null;
}
