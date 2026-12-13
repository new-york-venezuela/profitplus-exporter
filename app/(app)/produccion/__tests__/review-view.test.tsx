import { screen } from '../../../../test/dom-setup';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Patch } from '@/lib/production/validators';
import { fixture } from './fixture';

const { ReviewView } = await import('../components/review-view');
afterEach(cleanup);

const setup = (ok = true, plan = fixture()) => {
  const patch = mock(async (_p: Patch) => ok);
  render(<ReviewView plan={plan} patch={patch} />);
  return patch;
};
const input = () => screen.getByLabelText('Pan Blanco, mar 15') as HTMLInputElement;
const type = async (value: string) => {
  await userEvent.clear(input());
  if (value) await userEvent.type(input(), value);
  await userEvent.tab();
};

describe('ReviewView', () => {
  test('blank input saves 0', async () => {
    const patch = setup();
    await type('');
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ action: 'lines', changes: [{ lineId: 1, final: 0 }] }));
  });
  test('negative and decimal values are not sent', async () => {
    const patch = setup();
    await type('-3');
    await type('2.5');
    expect(patch).not.toHaveBeenCalled();
    expect(input().value).toBe('4');
  });
  test('a failed save restores the previous value', async () => {
    const patch = setup(false);
    await type('8');
    expect(patch).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input().value).toBe('4'));
  });
  test('"Revisado, siguiente" marks reviewed and selects the next customer', async () => {
    const patch = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Revisado, siguiente' }));
    await waitFor(() => screen.getByRole('heading', { name: 'Beta' }));
    expect(patch).toHaveBeenCalledWith({ action: 'reviewed', customerCodes: ['C1'], reviewed: true });
  });
  test('accept the rest marks only customers without opportunity', () => {
    const patch = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Aceptar sugerencia en los demás sin oportunidad' }));
    expect(patch).toHaveBeenCalledWith({ action: 'reviewed', customerCodes: ['C2'], reviewed: true });
  });
  test('the flag button appears only on opportunity rows', () => {
    const patch = setup();
    const buttons = screen.getAllByRole('button', { name: /avisar/i });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(patch).toHaveBeenCalledWith({ action: 'flag', customerCode: 'C1', sku: 'A', on: true });
  });
  test('an approved plan has no inputs', () => {
    setup(true, fixture({ status: 'approved', orderNumber: 1 }));
    expect(screen.queryByLabelText('Pan Blanco, mar 15')).toBeNull();
  });
});

describe('average and median', () => {
  test('both are shown under the quantity, and also on an approved order', () => {
    for (const status of ['draft', 'approved'] as const) {
      render(<ReviewView plan={fixture({ status })} patch={async () => true} />);
      screen.getByText('prom. 1,7 · med. 0');
      cleanup();
    }
  });
});
