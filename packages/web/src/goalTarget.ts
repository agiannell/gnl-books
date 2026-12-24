// The API's limit on a goal (packages/core/src/goals.ts).
const MAX_TARGET = 1000;

export const TARGET_RULE = `The goal must be a whole number from 1 to ${MAX_TARGET}`;

export function parseTarget(text: string): number | null {
  const target = text.trim();
  return /^\d+$/.test(target) && Number(target) >= 1 && Number(target) <= MAX_TARGET ? Number(target) : null;
}
