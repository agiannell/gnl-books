import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Question from '../src/Question.tsx';

describe('a question asked in place', () => {
  const pressBoth = async (busy: boolean) => {
    const onYes = vi.fn();
    const onNo = vi.fn();
    render(<Question question="Remove it?" yes="Yes, remove it" no="Keep it" busy={busy} onYes={onYes} onNo={onNo} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    return { onYes, onNo };
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('takes the focus at once, and scrolls only after a double press is over', () => {
    vi.useFakeTimers();
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    render(<Question question="Remove it?" yes="Yes" no="No" busy={false} onYes={() => {}} onNo={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Remove it?' }));

    vi.advanceTimersByTime(499);
    expect(scroll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  const scrollsAfterFocusing = (target: () => HTMLElement) => {
    vi.useFakeTimers();
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    render(
      <>
        <button type="button">Elsewhere</button>
        <Question question="Remove it?" yes="Yes" no="No" onYes={() => {}} onNo={() => {}} />
      </>,
    );
    target().focus();
    vi.advanceTimersByTime(500);
    return scroll.mock.calls.length > 0;
  };

  it('does not scroll once the focus has left it', () => {
    expect(scrollsAfterFocusing(() => screen.getByRole('button', { name: 'Elsewhere' }))).toBe(false);
  });

  it('scrolls while one of its buttons has the focus', () => {
    expect(scrollsAfterFocusing(() => screen.getByRole('button', { name: 'No' }))).toBe(true);
  });

  it('adds whom it is about to each button’s name', () => {
    render(
      <Question
        question="Let them in?"
        yes="Yes"
        no="Not yet"
        about="sam@example.test"
        onYes={() => {}}
        onNo={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Yes: sam@example.test' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not yet: sam@example.test' })).toBeTruthy();
  });

  describe('once its delayed scroll is due', () => {
    // Long past, and later for each test, so that one test's move is over for the next.
    let start = 0;

    const askAndWait = (scrolledBy: number) => {
      start += 10_000;
      vi.useFakeTimers({ now: start });
      let scrollY = 100;
      vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
      vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => void (scrollY += scrolledBy));
      const onYes = vi.fn();
      const onNo = vi.fn();
      render(<Question question="Remove it?" yes="Yes" no="No" onYes={onYes} onNo={onNo} />);
      vi.advanceTimersByTime(500);
      // `userEvent` stalls on Vitest's fake timers.
      vi.useRealTimers();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 500);
      const afterScroll = (ms: number) => clock.mockReturnValue(start + 500 + ms);
      return { onYes, onNo, afterScroll, user: userEvent.setup(), yes: screen.getByRole('button', { name: 'Yes' }) };
    };

    it('ignores “yes” just after the scroll moved the page, without looking unavailable', async () => {
      const { onYes, afterScroll, user, yes } = askAndWait(40);
      afterScroll(499);
      await user.click(yes);
      expect(onYes).not.toHaveBeenCalled();
      expect(yes.getAttribute('aria-disabled')).toBe('false');
    });

    it('ignores Enter on “yes” just after the scroll moved the page', async () => {
      const { onYes, user, yes } = askAndWait(40);
      yes.focus();
      await user.keyboard('{Enter}');
      expect(onYes).not.toHaveBeenCalled();
    });

    it('takes “no” just after the scroll moved the page', async () => {
      const { onNo, user } = askAndWait(40);
      await user.click(screen.getByRole('button', { name: 'No' }));
      expect(onNo).toHaveBeenCalledOnce();
    });

    it('takes “yes” once a double press is over', async () => {
      const { onYes, afterScroll, user, yes } = askAndWait(40);
      afterScroll(500);
      await user.click(yes);
      expect(onYes).toHaveBeenCalledOnce();
    });

    it('takes “yes” at once when the page did not move', async () => {
      const { onYes, user, yes } = askAndWait(0);
      await user.click(yes);
      expect(onYes).toHaveBeenCalledOnce();
    });
  });

  it('passes on each answer', async () => {
    const { onYes, onNo } = await pressBoth(false);
    expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([1, 1]);
  });

  it('takes no answer while busy', async () => {
    const { onYes, onNo } = await pressBoth(true);
    expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([0, 0]);
  });

  it('takes “no” but not “yes” while “yes” is unavailable', async () => {
    const onYes = vi.fn();
    const onNo = vi.fn();
    render(<Question question="Remove it?" yes="Yes" no="No" yesUnavailable onYes={onYes} onNo={onNo} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    await user.click(screen.getByRole('button', { name: 'No' }));
    expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([0, 1]);
  });
});
