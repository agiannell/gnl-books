import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHeldPosition } from '../src/useHeldPosition.ts';

describe('useHeldPosition', () => {
  it('keeps one row’s hold when another, holding nothing, goes away', () => {
    const holder = renderHook(() => useHeldPosition<HTMLDivElement>(false));
    const bystander = renderHook(() => useHeldPosition<HTMLDivElement>(false));
    holder.result.current.row.current = document.createElement('div');
    holder.result.current.hold();

    bystander.unmount();

    expect(document.documentElement.style.overflowAnchor).toBe('none');
    holder.unmount();
    expect(document.documentElement.style.overflowAnchor).toBe('');
  });
});
