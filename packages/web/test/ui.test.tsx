import { fireEvent, render, screen } from '@testing-library/react';
import { TextField } from '@radix-ui/themes';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { UNREACHABLE } from '../src/errors.ts';
import { Alert, ErrorAlert, Field, FocusKeepingButton, Loading, Panel, Status, TextLink } from '../src/ui.tsx';

describe('FocusKeepingButton', () => {
  const button = () => screen.getByRole('button') as HTMLButtonElement;
  const inForm = (props: { unavailable: boolean; answersPress?: boolean; disabled?: boolean }) => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <FocusKeepingButton type="submit" {...props} onClick={onClick}>
          Save
        </FocusKeepingButton>
      </form>,
    );
    return { onClick, onSubmit };
  };

  it('says it is unavailable without being disabled', () => {
    inForm({ unavailable: true });
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(button().hasAttribute('data-disabled')).toBe(true);
  });

  it('looks and is announced as usual when available', () => {
    inForm({ unavailable: false });
    expect(button().getAttribute('aria-disabled')).toBe('false');
    expect(button().hasAttribute('data-disabled')).toBe(false);
  });

  it('neither clicks nor submits while unavailable', () => {
    const { onClick, onSubmit } = inForm({ unavailable: true });
    fireEvent.click(button());
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('clicks and submits when available', () => {
    const { onClick, onSubmit } = inForm({ unavailable: false });
    fireEvent.click(button());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('still submits while unavailable if a press has an answer', () => {
    const { onSubmit } = inForm({ unavailable: true, answersPress: true });
    fireEvent.click(button());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('stays disabled, and looks it, when disabled for another reason', () => {
    inForm({ unavailable: false, disabled: true });
    expect(button().disabled).toBe(true);
    expect(button().hasAttribute('data-disabled')).toBe(true);
  });
});

describe('Alert', () => {
  it('is announced as an alert, with its words', () => {
    render(<Alert>Something went wrong: boom</Alert>);
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong: boom');
  });

  it('is not a status', () => {
    render(<Alert>x</Alert>);
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('ErrorAlert', () => {
  it('says what went wrong in plain words', () => {
    render(<ErrorAlert error={new TypeError('Failed to fetch')} />);
    expect(screen.getByRole('alert').textContent).toBe(UNREACHABLE);
  });

  it('tries again when asked', () => {
    const retry = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    render(<ErrorAlert error={new TypeError('Failed to fetch')} onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('offers no retry when there is nothing to retry', () => {
    render(<ErrorAlert error={new Error('Shelf entry not found')} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('Status', () => {
  it('is announced politely as a status, with its words', () => {
    render(<Status>Added to Read</Status>);
    expect(screen.getByRole('status').textContent).toBe('Added to Read');
  });

  it('is not an alert', () => {
    render(<Status>x</Status>);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Loading', () => {
  it('says "Loading…" unless told otherwise', () => {
    render(<Loading />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });

  it('can say something else', () => {
    render(<Loading>Searching…</Loading>);
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
  });
});

describe('Field', () => {
  it('names the control inside it, so it can be found and focused by its label', () => {
    render(
      <Field label="Parent PIN">
        <TextField.Root />
      </Field>,
    );
    expect(screen.getByLabelText('Parent PIN').tagName).toBe('INPUT');
  });

  it('keeps two fields apart', () => {
    render(
      <>
        <Field label="Name">
          <input />
        </Field>
        <Field label="Name again">
          <input />
        </Field>
      </>,
    );
    expect(screen.getByLabelText('Name')).not.toBe(screen.getByLabelText('Name again'));
  });

  it('works with a native select, whose options are not part of the label', () => {
    render(
      <Field label="Shelf">
        <select>
          <option>Want to read</option>
        </select>
      </Field>,
    );
    expect(screen.getByLabelText('Shelf').tagName).toBe('SELECT');
  });
});

describe('Panel', () => {
  it('is a landmark named by its own heading', () => {
    render(
      <Panel id="x-heading" title="Readers">
        <p>inside</p>
      </Panel>,
    );
    const region = screen.getByRole('region', { name: 'Readers' });
    expect(region.contains(screen.getByText('inside'))).toBe(true);
    expect(screen.getByRole('heading', { level: 2, name: 'Readers' })).toBeTruthy();
  });
});

describe('TextLink', () => {
  it('is an ordinary link to the page it names', () => {
    render(
      <MemoryRouter>
        <TextLink to="/p/p-2/add">Add it yourself</TextLink>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Add it yourself' }).getAttribute('href')).toBe('/p/p-2/add');
  });
});
