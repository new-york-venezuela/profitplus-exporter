import { screen } from '../../../../../test/dom-setup';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

mock.module('posthog-js', () => ({ default: { capture: () => {} } }));
const { default: TabPreciosInsumos } = await import('../tab-precios-insumos');

const base = { categoria: 'Insumo', unidad: 'KG', estado: 'ok', fuente: 'actual', nota: '', lastSupplier: 'P', lastDoc: 'D', lastArticle: 'A', avgCount: 2, diffPct: 0.1, lastPerPieceUsd: null, avgPerPieceUsd: null };
const payload = {
  rows: [
    { ...base, nombre: 'Azucar', lastPriceUsd: 1.82, lastDate: '2026-11-24', avgPriceUsd: 1.65 },
    { ...base, nombre: 'Oregano', estado: 'sin_compras', fuente: null, lastPriceUsd: null, lastDate: null, avgPriceUsd: null, diffPct: null, avgCount: 0 },
    { ...base, nombre: 'Agua', estado: 'fijo', fuente: 'fijo', lastPriceUsd: 0.5, lastDate: null, avgPriceUsd: null, diffPct: null, avgCount: 0 },
    { ...base, nombre: 'Bolsa 4 granos', categoria: 'Empaque', unidad: 'UNID', lastPriceUsd: 0.14, lastDate: '2026-07-21', avgPriceUsd: 0.14, diffPct: 0 },
  ],
  sinCompras: [], descartados: [], candidatos: [],
};
const props = { dateRange: '30d', currency: 'usd', granularity: 'month', returnsBasis: 'devolucion' } as const;

beforeEach(() => {
  globalThis.fetch = mock(async () => ({ ok: true, status: 200, json: async () => payload }) as unknown as Response) as unknown as typeof fetch;
});
afterEach(cleanup);

describe('TabPreciosInsumos', () => {
  test('null price renders "Sin datos", never $0', async () => {
    render(<TabPreciosInsumos {...props} />);
    const row = (await screen.findByText('Oregano')).closest('tr')!;
    expect(row.textContent).toContain('Sin datos');
    expect(row.textContent).not.toContain('$0');
  });
  test('fixed estimate shows a Fijo badge', async () => {
    render(<TabPreciosInsumos {...props} />);
    const row = (await screen.findByText('Agua')).closest('tr')!;
    expect(row.textContent).toContain('Fijo');
  });
  test('categoria filter hides other rows', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'Empaque' } });
    await waitFor(() => expect(screen.queryByText('Azucar')).toBeNull());
    expect(screen.getByText('Bolsa 4 granos')).toBeTruthy();
  });
  test('search by name filters rows', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    await userEvent.type(screen.getByPlaceholderText('Buscar insumo…'), 'oreg');
    await waitFor(() => expect(screen.queryByText('Azucar')).toBeNull());
    expect(screen.getByText('Oregano')).toBeTruthy();
  });
  test('export link points at the xlsx format', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect(screen.getByText('Exportar a Excel').getAttribute('href')).toBe('/api/precios-insumos?format=xlsx');
  });
});
