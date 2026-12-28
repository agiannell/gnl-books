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

  it('adds whom it is about to each button’s name', () => {
    render(<Question question="Let them in?" yes="Yes" no="Not yet" about="sam@example.test" onYes={() => {}} onNo={() => {}} />);
    expect(screen.getByRole('button', { name: 'Yes: sam@example.test' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not yet: sam@example.test' })).toBeTruthy();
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
