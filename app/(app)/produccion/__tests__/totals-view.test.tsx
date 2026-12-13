import { screen } from '../../../../test/dom-setup';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Patch } from '@/lib/production/validators';
import { fixture } from './fixture';

const { TotalsView } = await import('../components/totals-view');
const { PlanBanner } = await import('../components/plan-banner');
afterEach(cleanup);
const patch = () => mock(async (_p: Patch) => true);

describe('TotalsView', () => {
  test('null error renders "Sin datos"', () => {
    render(<TotalsView plan={fixture()} patch={patch()} />);
    screen.getByText('±12%');
    screen.getByText('Sin datos');
  });
  test('other customers and consignment are editable', async () => {
    const p = patch();
    render(<TotalsView plan={fixture()} patch={p} />);
    const chain = screen.getByLabelText('Cadena, Pan Blanco, mar 15');
    await userEvent.clear(chain);
    await userEvent.type(chain, '12');
    await userEvent.tab();
    await waitFor(() => expect(p).toHaveBeenCalledWith({ action: 'lines', changes: [{ lineId: 4, final: 12 }] }));
    screen.getByLabelText('Otros clientes, Pan Blanco, mar 15');
  });
  test('approve', () => {
    const p = patch();
    render(<TotalsView plan={fixture()} patch={p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Aprobar y crear orden' }));
    expect(p).toHaveBeenCalledWith({ action: 'approve' });
  });
  test('an approved plan shows the order number and has no inputs', () => {
    render(<TotalsView plan={fixture({ status: 'approved', orderNumber: 1 })} patch={patch()} />);
    screen.getByText(/OP-0001/);
    screen.getByRole('button', { name: 'Reabrir plan' });
    expect(document.querySelectorAll('input')).toHaveLength(0);
  });
});

describe('printing the order', () => {
  const approved = () => fixture({ status: 'approved', orderNumber: 1, approvedBy: 'Ana', approvedAt: Date.UTC(2026, 11, 13, 18) });
  test('an approved order can be printed, with who approved it and when', () => {
    const print = mock(() => {});
    window.print = print;
    render(<TotalsView plan={approved()} patch={patch()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir orden' }));
    expect(print).toHaveBeenCalled();
    screen.getByText(/Horneado 2026-12-14 · Entrega mar 15 · Aprobada por Ana el 13\/12\/2026/);
  });
  test('the approver is printed once, not repeated in the heading', () => {
    render(<TotalsView plan={approved()} patch={patch()} />);
    expect(screen.getByText('· Aprobada por Ana').className).toContain('print:hidden');
  });
  test('a draft has no print button', () => {
    render(<TotalsView plan={fixture()} patch={patch()} />);
    expect(screen.queryByRole('button', { name: 'Imprimir orden' })).toBeNull();
  });
  test('error column, breakdown and buttons stay off the paper', () => {
    render(<TotalsView plan={approved()} patch={patch()} />);
    expect(screen.getByText('Error típico').className).toContain('print:hidden');
    expect(screen.getByText('Desglose mar 15').closest('section')!.className).toContain('print:hidden');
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
