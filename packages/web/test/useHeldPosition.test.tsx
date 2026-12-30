import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  describe('holding a row on a faked page', () => {
    let rowTop: number;
    let scrollY: number;
    let resized: (() => void) | null;

    beforeEach(() => {
      rowTop = 300;
      scrollY = 0;
      resized = null;
      vi.stubGlobal('ResizeObserver', function (callback: () => void) {
        return { observe: () => void (resized = callback), disconnect: () => void (resized = null) };
      });
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
      vi.spyOn(window, 'scrollBy').mockImplementation((_x, y) => {
        scrollY += y as number;
        rowTop -= y as number;
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    const startSaving = () => {
      const hook = renderHook(({ settled }) => useHeldPosition<HTMLDivElement>(settled), {
        initialProps: { settled: false },
      });
      const row = document.createElement('div');
      row.getBoundingClientRect = () => ({ top: rowTop }) as DOMRect;
      hook.result.current.row.current = row;
      hook.result.current.hold();
      return hook;
    };

    describe('while it still saves', () => {
      it('keeps the row in place at each draw', () => {
        const hook = startSaving();
        rowTop -= 200;

        hook.rerender({ settled: false });

        expect(rowTop).toBe(300);
      });

      it('brings the row back once the page is long enough again', () => {
        const hook = startSaving();
        vi.mocked(window.scrollBy).mockImplementationOnce(() => {});
        rowTop -= 200;
        scrollY = 40;
        hook.rerender({ settled: false });
        window.dispatchEvent(new Event('scroll'));

        hook.rerender({ settled: true });

        expect(rowTop).toBe(300);
      });

      it('lets go of a row that goes away', () => {
        const hook = startSaving();
        hook.result.current.row.current = null;

        hook.rerender({ settled: false });
        hook.rerender({ settled: true });

        expect(document.documentElement.style.overflowAnchor).toBe('');
      });
    });

    describe('once the row has settled', () => {
      const settle = () => {
        const hook = startSaving();
        hook.rerender({ settled: true });
        return hook;
      };

      const growAbove = (height: number) => {
        rowTop += height;
        resized?.();
      };

      it('keeps the row in place when more loads above it', () => {
        settle();

        growAbove(220);

        expect(rowTop).toBe(300);
      });

      it('does not move the page twice when it settles again', () => {
        const hook = settle();
        growAbove(220);

        hook.rerender({ settled: false });
        hook.rerender({ settled: true });

        expect(rowTop).toBe(300);
      });

      it('leaves the page where the reader has scrolled it', () => {
        settle();
        scrollY = 50;

        growAbove(220);

        expect(rowTop).toBe(520);
        expect(document.documentElement.style.overflowAnchor).toBe('');
      });

      it.each(['scroll', 'pointerdown', 'keydown', 'resize'])('lets go on %s', (type) => {
        settle();
        if (type === 'scroll') scrollY = 50;

        window.dispatchEvent(new Event(type));

        expect(resized).toBeNull();
        expect(document.documentElement.style.overflowAnchor).toBe('');
      });

      it('lets go when the page is left', () => {
        const hook = settle();

        hook.unmount();

        expect(resized).toBeNull();
        expect(document.documentElement.style.overflowAnchor).toBe('');
      });
    });
  });
});
