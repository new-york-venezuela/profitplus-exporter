import { screen } from '../../../../test/dom-setup';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Patch } from '@/lib/production/validators';
import { fixture } from './fixture';

const { QuantitiesView } = await import('../components/quantities-view');
const { PlanBanner } = await import('../components/plan-banner');
afterEach(cleanup);

const setup = (plan = fixture(), ok = true) => {
  const patch = mock(async (_p: Patch) => ok);
  render(<QuantitiesView plan={plan} patch={patch} />);
  return patch;
};
const input = () => screen.getByLabelText('Hornear, Pan Blanco') as HTMLInputElement;
const type = async (value: string) => {
  await userEvent.clear(input());
  if (value) await userEvent.type(input(), value);
  await userEvent.tab();
};
const approved = () => fixture({ status: 'approved', orderNumber: 1, approvedBy: 'Ana', approvedAt: Date.UTC(2026, 11, 13, 18) });
const open = () => fireEvent.click(screen.getByRole('button', { name: /Pan Blanco/ }));

describe('QuantitiesView', () => {
  test('shows the weeks behind the number and the typical error', () => {
    setup();
    screen.getByText('10 · 14');
    screen.getByText('±12%');
    screen.getByText('Sin datos');
  });
  test('the bake quantity is editable; blank is 0', async () => {
    const patch = setup();
    await type('');
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ action: 'quantity', sku: 'A', final: 0 }));
  });
  test('negative and decimal values are not sent', async () => {
    const patch = setup();
    await type('-3');
    await type('2.5');
    expect(patch).not.toHaveBeenCalled();
    expect(input().value).toBe('12');
  });
  test('a failed save restores the previous value', async () => {
    const patch = setup(fixture(), false);
    await type('8');
    expect(patch).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input().value).toBe('12'));
  });
  test('opening a product shows who buys it, with averages, and can mark a buyer', () => {
    const patch = setup();
    expect(screen.queryByText('Alfa')).toBeNull();
    open();
    screen.getByText('Alfa');
    screen.getByText('10,5');
    screen.getByText('1,5');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Avisar al vendedor de Beta' }));
    expect(patch).toHaveBeenCalledWith({ action: 'flag', customerCode: 'C2', sku: 'A', on: true });
  });
  test('buyers can be searched and filtered by seller', async () => {
    setup();
    open();
    await userEvent.type(screen.getByLabelText('Buscar comprador'), 'bet');
    expect(screen.queryByText('Alfa')).toBeNull();
    await userEvent.type(screen.getByLabelText('Buscar comprador'), '{Backspace>3}');
    await userEvent.selectOptions(screen.getByLabelText('Vendedor'), 'Ana');
    screen.getByText('Alfa');
    expect(screen.queryByText('Beta')).toBeNull();
  });
  test('approve', () => {
    const patch = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y crear orden' }));
    expect(patch).toHaveBeenCalledWith({ action: 'approve' });
  });
  test('an approved order has no quantity inputs, shows its number and prints', () => {
    const print = mock(() => {});
    window.print = print;
    setup(approved());
    screen.getByText(/OP-0001/);
    expect(screen.queryByLabelText('Hornear, Pan Blanco')).toBeNull();
    screen.getByText(/Horneado 2026-12-14 · Entrega mar 15 · Aprobada por Ana el 13\/12\/2026/);
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir orden' }));
    expect(print).toHaveBeenCalled();
    expect(screen.getByText('· Aprobada por Ana').className).toContain('print:hidden');
    expect(screen.getByText('Error típico').className).toContain('print:hidden');
    expect(screen.getByRole('button', { name: 'Reabrir plan' }).parentElement!.className).toContain('print:hidden');
  });
});

describe('PlanBanner', () => {
  test('stale data shows a warning', () => {
    render(<PlanBanner plan={fixture({ dataThrough: '2026-12-08' })} today="2026-12-14" />);
    screen.getByRole('alert');
    screen.getByText(/Las ventas no reflejan la demanda no atendida/);
  });
  test('fresh data does not', () => {
    render(<PlanBanner plan={fixture()} today="2026-12-14" />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
