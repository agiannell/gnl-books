import { vi } from 'vitest';

export function captureOutput() {
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const text = () => write.mock.calls.map(([chunk]) => String(chunk)).join('');
  return {
    text,
    lines: (): Record<string, any>[] =>
      text()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    restore: () => write.mockRestore(),
  };
}
