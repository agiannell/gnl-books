import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ReaderAvatar from '../src/ReaderAvatar.tsx';

const SAM = { id: 'p-1', name: 'Sam', emoji: null, color: '#3366cc', isParent: false };

const avatar = (container: HTMLElement) => container.firstElementChild as HTMLElement;

describe('ReaderAvatar', () => {
  it('carries the reader’s color', () => {
    const { container } = render(<ReaderAvatar reader={SAM} />);
    expect(avatar(container).style.getPropertyValue('--reader-color')).toMatch(/^(#3366cc|rgb\(51, 102, 204\))$/i);
  });

  it.each([
    [undefined, 'reader-avatar', '28'],
    ['sm', 'reader-avatar reader-avatar-sm', '15'],
    ['xs', 'reader-avatar reader-avatar-xs', '15'],
  ] as const)('draws size %s with its own circle and stand-in icon', (size, className, iconWidth) => {
    const { container } = render(<ReaderAvatar reader={SAM} size={size} />);
    expect(avatar(container).className).toBe(className);
    expect(container.querySelector('svg')!.getAttribute('width')).toBe(iconWidth);
  });
});
