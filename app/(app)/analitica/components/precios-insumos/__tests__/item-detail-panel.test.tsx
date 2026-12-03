import { screen } from '../../../../../../test/dom-setup';
import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import type { DwhPriceRow } from '@/lib/purchase-prices/dwh-view';
import { ItemDetailPanel, purchaseTooltipText } from '../item-detail-panel';

const row = (over: Partial<DwhPriceRow> = {}): DwhPriceRow => ({
  nombre: 'Azucar', categoria: 'Insumo', unidad: 'KG', estado: 'ok', fuente: 'actual', nota: 'Revisar proveedor',
  lastPriceUsd: 1.82, lastDate: '2026-11-24', lastSupplier: 'Prov A', lastDoc: 'D1', lastArticle: 'A1',
  avgPriceUsd: 1.7, avgCount: 3, diffPct: 0.07, lastPerPieceUsd: null, avgPerPieceUsd: null, motivo: null,
  stock: { total: 420, unit: 'KG', sameUnit: true, byWarehouse: [{ warehouse: 'Materia Prima', stock: 400, unit: 'KG' }, { warehouse: 'Empaque', stock: 20, unit: 'KG' }], coverageDays: 10 },
  detail: {
    frequency: { purchases: 12, medianGapDays: 9, avgQtyPerPurchase: 380, qtyPerDay: 42 },
    stability: { minUsd: 1.6, maxUsd: 1.9, cv: 0.043 },
    suppliers: [
      { supplier: 'Prov A', purchases: 8, avgUsd: 1.75, lastUsd: 1.82, lastDate: '2026-11-24' },
      { supplier: 'Sin proveedor', purchases: 4, avgUsd: 1.7, lastUsd: 1.7, lastDate: '2026-10-01' },
    ],
    series: [
      { date: '2026-10-01', supplier: 'Sin proveedor', priceUsd: 1.7, quantity: 100 },
      { date: '2026-11-24', supplier: 'Prov A', priceUsd: 1.82, quantity: 400 },
    ],
  },
  ...over,
});

afterEach(cleanup);

describe('purchaseTooltipText', () => {
  test('names the date, supplier, price and quantity, never an epoch number', () => {
    const text = purchaseTooltipText({ date: '2026-11-24', supplier: 'Prov A', priceUsd: 1.82, quantity: 400 }, 'KG');
    expect(text).toBe('2026-11-24 · Prov A · $1.82 · 400 KG');
    expect(text).not.toMatch(/\d{10,}/);
  });
});

describe('ItemDetailPanel', () => {
  test('an item without purchases explains why', () => {
    render(<ItemDetailPanel row={row({ detail: null, estado: 'sin_compras', motivo: 'Todas las líneas descartadas', nota: '' })} />);
    expect(screen.getByText('Todas las líneas descartadas')).toBeTruthy();
  });

  test('shows purchase frequency and price stability', () => {
    render(<ItemDetailPanel row={row()} />);
    expect(screen.getByText(/12 compras en 12 meses/)).toBeTruthy();
    expect(screen.getByText(/cada 9 días/)).toBeTruthy();
    expect(screen.getByText(/380 KG por compra/)).toBeTruthy();
    expect(screen.getByText(/42 KG por día/)).toBeTruthy();
    expect(screen.getByText(/\$1\.60/)).toBeTruthy();
    expect(screen.getByText(/±4\.3%/)).toBeTruthy();
  });

  test('shows the inventory per warehouse and the days of coverage', () => {
    render(<ItemDetailPanel row={row()} />);
    expect(screen.getByText(/Inventario: 420 KG/)).toBeTruthy();
    expect(screen.getByText(/Materia Prima 400 KG/)).toBeTruthy();
    expect(screen.getByText(/Empaque 20 KG/)).toBeTruthy();
    expect(screen.getByText(/Cobertura: ~10 días/)).toBeTruthy();
  });

  test('coverage reads Sin datos when it cannot be computed; another stock unit is spelled out', () => {
    const r = row();
    r.stock = { total: 12, unit: 'UNID', sameUnit: false, byWarehouse: [{ warehouse: 'Materia Prima', stock: 12, unit: 'UNID' }], coverageDays: null };
    render(<ItemDetailPanel row={r} />);
    expect(screen.getByText(/Inventario: 12 UNID/)).toBeTruthy();
    expect(screen.getByText(/Cobertura: Sin datos/)).toBeTruthy();
  });

  test('no inventory figure at all reads Sin datos', () => {
    render(<ItemDetailPanel row={row({ stock: null })} />);
    expect(screen.getByText(/Inventario: Sin datos/)).toBeTruthy();
  });

  test('lists purchases by supplier in an accessible table', () => {
    render(<ItemDetailPanel row={row()} />);
    const table = screen.getByRole('table', { name: 'Compras por proveedor' });
    expect(table.textContent).toContain('Prov A');
    expect(table.textContent).toContain('Sin proveedor');
  });

  test('unknown figures read "Sin datos", never zero', () => {
    const r = row();
    r.detail!.frequency = { purchases: 1, medianGapDays: null, avgQtyPerPurchase: 5, qtyPerDay: null };
    r.detail!.stability = { minUsd: 1.8, maxUsd: 1.8, cv: null };
    const { container } = render(<ItemDetailPanel row={r} />);
    expect(screen.getByText(/1 compra en 12 meses/)).toBeTruthy();
    expect(container.textContent!.match(/Sin datos/g)!.length).toBe(3); // median gap, qty per day, variation
    expect(container.textContent).not.toMatch(/\b0 KG por día/);
  });

  test('a single purchase and a single supplier render without errors', () => {
    const r = row();
    r.detail!.series = [r.detail!.series[1]];
    r.detail!.suppliers = [r.detail!.suppliers[0]];
    expect(() => render(<ItemDetailPanel row={r} />)).not.toThrow();
  });

  test('fixed or unpriced items show only their note', () => {
    render(<ItemDetailPanel row={row({ detail: null, estado: 'fijo', nota: 'Estimado fijo' })} />);
    expect(screen.getByText('Estimado fijo')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  test('shows the last supplier and the note', () => {
    render(<ItemDetailPanel row={row()} />);
    expect(screen.getByText(/Último proveedor: Prov A/)).toBeTruthy();
    expect(screen.getByText('Revisar proveedor')).toBeTruthy();
  });
});
