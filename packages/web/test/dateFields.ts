import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

type DateName = 'Start date' | 'Finish date';

export const dateGroup = (name: DateName, scope: HTMLElement = document.body) =>
  within(scope).getByRole('group', { name });

export const region = (name: string) => screen.getByRole('region', { name });

export const dayBox = (name: DateName, scope?: HTMLElement) =>
  within(dateGroup(name, scope)).getByLabelText('Exact day') as HTMLInputElement;

export const yearBox = (name: DateName, scope?: HTMLElement) =>
  within(dateGroup(name, scope)).getByLabelText('Year') as HTMLInputElement;

export const monthList = (name: DateName, scope?: HTMLElement) =>
  within(dateGroup(name, scope)).getByLabelText('Month') as HTMLSelectElement;

export const switchButton = (name: DateName, scope?: HTMLElement) =>
  within(dateGroup(name, scope)).getByRole('button', { name: /^I (know|only know)/ });

export async function openDayBox(user: UserEvent, name: DateName, scope?: HTMLElement) {
  if (within(dateGroup(name, scope)).queryByLabelText('Year')) await user.click(switchButton(name, scope));
  return dayBox(name, scope);
}

export const findInPanel = (panel: string, name: DateName) =>
  waitFor(() => {
    const scope = region(panel);
    dateGroup(name, scope);
    return scope;
  });
