import { describe, test, expect } from 'bun:test';
import { buildClientRows, type ClientInvoiceSqlRow } from '../clientes-rows';

const SNAP = '2026-11-26';
function inv(over: Partial<ClientInvoiceSqlRow>): ClientInvoiceSqlRow {
  return {
    key: '1', name: 'Casa A', rif: 'J-1', customerCode: 'C1', customerName: 'Tienda 1', invoiceNumber: 'F1',
    invoiceDate: '2026-09-10', saldo: 111.6, subtotal: 110, vat: 1.6, retentionReceived: 0, isAgent: true, ...over,
  };
}

describe('buildClientRows', () => {
  test('a casa matriz mixing agent and non-agent stores sums retención over agent stores only', () => {
    const rows = buildClientRows([
      inv({ invoiceNumber: 'F1' }),
      inv({ invoiceNumber: 'F2', customerCode: 'C2', customerName: 'Tienda 2', isAgent: false, retentionReceived: null, saldo: 116, subtotal: 100, vat: 16 }),
    ], 2, SNAP);
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.stores).toBe(2);
    expect(r.agentStores).toBe(1);
    expect(r.openInvoices).toBe(2);
    expect(r.withoutRetention).toBe(1);
    expect(r.retentionPending).toEqual({ bs: 1.2, usd: 0.6 });
    expect(r.cashPending).toEqual({ bs: 226.4, usd: 113.2 });
    const f2 = r.invoices.find(i => i.number === 'F2')!;
    expect(f2.retentionPending).toBeNull();
    expect(f2.missing).toBe(false);
    expect(f2.monthsLate).toBeNull();
  });

  test('no agent store: retención columns are N/A (null)', () => {
    const [r] = buildClientRows([inv({ isAgent: false, retentionReceived: null })], 2, SNAP);
    expect(r.agentStores).toBe(0);
    expect(r.retentionPending).toBeNull();
    expect(r.worstMonthsLate).toBeNull();
    expect(r.withoutRetention).toBe(0);
  });

  test('agent invoice with IVA 0 is not missing', () => {
    const [r] = buildClientRows([inv({ vat: 0, subtotal: 111.6 })], 2, SNAP);
    expect(r.invoices[0].missing).toBe(false);
    expect(r.withoutRetention).toBe(0);
  });

  test('months late and worst months late come from the pending agent invoices', () => {
    const [r] = buildClientRows([inv({ invoiceNumber: 'F1' }), inv({ invoiceNumber: 'F3', invoiceDate: '2026-11-03' })], 2, SNAP);
    expect(r.invoices.find(i => i.number === 'F1')!.monthsLate).toBe(2);
    expect(r.invoices.find(i => i.number === 'F3')!.monthsLate).toBe(0);
    expect(r.worstMonthsLate).toBe(2);
    expect(r.invoices[0].number).toBe('F1'); // worst first
  });

  test('rows are ordered by retención pending desc, N/A last', () => {
    const rows = buildClientRows([
      inv({ key: '1', name: 'Pequeña', invoiceNumber: 'A', vat: 1.6 }),
      inv({ key: '2', name: 'Grande', invoiceNumber: 'B', vat: 16, saldo: 1000 }),
      inv({ key: '3', name: 'NoAgente', invoiceNumber: 'C', isAgent: false, retentionReceived: null, saldo: 99999 }),
    ], 2, SNAP);
    expect(rows.map(r => r.name)).toEqual(['Grande', 'Pequeña', 'NoAgente']);
  });

  test('no rate gives null USD; snapshot predating the columns gives null amounts', () => {
    const [noRate] = buildClientRows([inv({})], null, SNAP);
    expect(noRate.retentionPending).toEqual({ bs: 1.2, usd: null });
    const [legacy] = buildClientRows([inv({ subtotal: null, vat: null, retentionReceived: null })], 2, SNAP);
    expect(legacy.subtotal).toBeNull();
    expect(legacy.retentionPending).toBeNull();
    expect(legacy.invoices[0].missing).toBe(false);
  });
});
