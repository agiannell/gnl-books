import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

  it('passes on each answer', async () => {
    const { onYes, onNo } = await pressBoth(false);
    expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([1, 1]);
  });

  it('takes no answer while busy', async () => {
    const { onYes, onNo } = await pressBoth(true);
    expect([onYes.mock.calls.length, onNo.mock.calls.length]).toEqual([0, 0]);
  });
});
