import { screen } from '../../../../../test/dom-setup';
import { within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CxcClientRow } from '../../types';

const { CxcClientesTable } = await import('../cxc/clientes-table');
afterEach(cleanup);

const d = (bs: number, usd: number | null = null) => ({ bs, usd });

const agent: CxcClientRow = {
  key: '1', name: 'Casa Agente', rif: 'J-1', stores: 2, agentStores: 2, openInvoices: 2, withoutRetention: 1,
  subtotal: d(200), vat: d(32), retentionPending: d(24), cashPending: d(208), worstMonthsLate: 2,
  invoices: [
    { number: 'F100', customerName: 'Tienda 1', invoiceDate: '2026-09-10', saldo: d(116), subtotal: d(100), vat: d(16), retentionPending: d(12), monthsLate: 2, missing: true },
    { number: 'F101', customerName: 'Tienda 2', invoiceDate: '2026-11-02', saldo: d(116), subtotal: d(100), vat: d(16), retentionPending: d(0), monthsLate: null, missing: false },
  ],
};
const normal: CxcClientRow = {
  key: '2', name: 'Casa Normal', rif: 'J-2', stores: 1, agentStores: 0, openInvoices: 1, withoutRetention: 0,
  subtotal: d(100), vat: d(16), retentionPending: null, cashPending: d(116), worstMonthsLate: null,
  invoices: [{ number: 'F200', customerName: 'Normal 1', invoiceDate: '2026-11-05', saldo: d(116), subtotal: d(100), vat: d(16), retentionPending: null, monthsLate: null, missing: false }],
};

describe('CxcClientesTable', () => {
  test('a customer that does not withhold shows N/A in the retención columns', () => {
    render(<CxcClientesTable rows={[normal]} currency="bs" />);
    expect(screen.getAllByText('N/A')).toHaveLength(3); // sin retención, retención pendiente, peor atraso
  });

  test('shows open-invoice and missing-retención counts and the worst delay for an agent', () => {
    render(<CxcClientesTable rows={[agent]} currency="bs" />);
    expect(screen.getByText('Casa Agente')).toBeTruthy();
    expect(screen.getByText('Bs. 24,00')).toBeTruthy(); // two decimals
    expect(screen.getByText('2 meses')).toBeTruthy();
  });

  test('expanding a row lists its invoices with the Sin retención flag', async () => {
    render(<CxcClientesTable rows={[agent]} currency="bs" />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Expandir' }));
    expect(screen.getByText('F100')).toBeTruthy();
    expect(screen.getByText('F101')).toBeTruthy();
    const flagged = screen.getByText('F100').closest('tr')!;
    expect(within(flagged).getByText('Sin retención')).toBeTruthy();
    const ok = screen.getByText('F101').closest('tr')!;
    expect(within(ok).queryByText('Sin retención')).toBeNull();
  });

  test('USD with no rate reads Sin datos', () => {
    render(<CxcClientesTable rows={[agent]} currency="usd" />);
    expect(screen.getAllByText('Sin datos').length).toBeGreaterThan(0);
  });

  test('empty list shows an empty-state message', () => {
    render(<CxcClientesTable rows={[]} currency="bs" />);
    expect(screen.getByText('Sin facturas abiertas en el último snapshot.')).toBeTruthy();
  });
});
