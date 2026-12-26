import { ApolloProvider } from '@apollo/client/react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApolloClient } from '../src/apollo.ts';
import CreateFamily from '../src/CreateFamily.tsx';
import { createParentSession } from '../src/parentSession.ts';
import { ParentSessionProvider } from '../src/ParentSessionProvider.tsx';
import PinForm from '../src/PinForm.tsx';
import { fakeApi } from './fakeApi.ts';

const client = () => createApolloClient({ getAccessToken: async () => 'tok', fetch: fakeApi({}).fetch });
const unlockForm = () =>
  render(
    <ApolloProvider client={client()}>
      <ParentSessionProvider session={createParentSession()}>
        <PinForm />
      </ParentSessionProvider>
    </ApolloProvider>,
  );
const familyForm = () =>
  render(
    <MemoryRouter>
      <ApolloProvider client={client()}>
        <CreateFamily />
      </ApolloProvider>
    </MemoryRouter>,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the PIN boxes', () => {
  it.each([
    ['unlocking', unlockForm, 'Parent PIN'],
    ['choosing', familyForm, 'Parent PIN'],
    ['confirming', familyForm, 'Parent PIN again'],
  ])('when %s, is a hidden numeric box in the dot font', (_when, renderForm, label) => {
    renderForm();
    const box = screen.getByLabelText<HTMLInputElement>(label);
    expect(box.type).toBe('password');
    expect(box.inputMode).toBe('numeric');
    expect(box.maxLength).toBe(8);
    expect(box.getAttribute('autocomplete')).toBe('one-time-code');
    expect(box.closest('.pin-box')).not.toBeNull();
  });

  it('keeps the dot font off the other boxes', () => {
    familyForm();
    expect(screen.getByLabelText('Family name').closest('.pin-box')).toBeNull();
    expect(screen.getByLabelText('Your name').closest('.pin-box')).toBeNull();
  });

  it('starts loading the font before anything is typed', () => {
    const load = vi.spyOn(document.fonts, 'load');
    unlockForm();
    expect(load).toHaveBeenCalledWith('1em "PIN Dots"');
  });

  it('logs a font that cannot load, and keeps the box', async () => {
    const failure = new Error('NetworkError');
    vi.spyOn(document.fonts, 'load').mockRejectedValue(failure);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    unlockForm();
    await waitFor(() => expect(log).toHaveBeenCalledWith('The PIN box font did not load', failure));
    expect(screen.getByLabelText('Parent PIN')).toBeTruthy();
  });
});
