import { screen } from '../../../../../test/dom-setup';
import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

mock.module('posthog-js', () => ({ default: { capture: () => {} } }));
const { default: TabPreciosInsumos } = await import('../tab-precios-insumos');

const detail = {
  frequency: { purchases: 4, medianGapDays: 10, avgQtyPerPurchase: 100, qtyPerDay: 8 },
  stability: { minUsd: 1.6, maxUsd: 1.9, cv: 0.05 },
  suppliers: [{ supplier: 'Prov A', purchases: 4, avgUsd: 1.75, lastUsd: 1.82, lastDate: '2026-11-24' }],
  series: [{ date: '2026-11-24', supplier: 'Prov A', priceUsd: 1.82, quantity: 100 }],
};
const base = { categoria: 'Insumo', unidad: 'KG', estado: 'ok', fuente: 'actual', nota: '', lastSupplier: 'P', lastDoc: 'D', lastArticle: 'A', avgCount: 2, diffPct: 0.1, lastPerPieceUsd: null, avgPerPieceUsd: null, motivo: null, detail: null, stock: { total: 350, unit: 'KG', sameUnit: true, byWarehouse: [], coverageDays: null } };
const payload = {
  rows: [
    { ...base, nombre: 'Azucar', lastPriceUsd: 1.82, lastDate: '2026-11-24', avgPriceUsd: 1.65, detail },
    { ...base, nombre: 'Oregano', estado: 'sin_compras', fuente: null, lastPriceUsd: null, lastDate: null, avgPriceUsd: null, diffPct: null, avgCount: 0 },
    { ...base, nombre: 'Agua', estado: 'fijo', fuente: 'fijo', lastPriceUsd: 0.5, lastDate: null, avgPriceUsd: null, diffPct: null, avgCount: 0 },
    { ...base, nombre: 'Bolsa 4 granos', categoria: 'Empaque', unidad: 'UNID', lastPriceUsd: 0.14, lastDate: '2026-07-21', avgPriceUsd: 0.14, diffPct: 0, detail },
  ],
  descartados: [],
  loadedAtUtc: '2026-12-03T10:00:00.000Z',
};
const props = { dateRange: '30d', currency: 'usd', granularity: 'month', returnsBasis: 'devolucion' } as const;
const respond = (body: unknown, ok = true) => {
  globalThis.fetch = mock(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }) as unknown as Response) as unknown as typeof fetch;
};

beforeEach(() => respond(payload));
afterEach(cleanup);

describe('TabPreciosInsumos', () => {
  test('reads the DWH route', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe('/api/dwh/precios-insumos');
  });
  test('items without purchases are hidden by default and shown with the toggle', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect(screen.queryByText('Oregano')).toBeNull();
    expect(screen.getByText('Agua')).toBeTruthy(); // fixed price still shown: it has a price
    await userEvent.click(screen.getByLabelText('Mostrar sin compras (1)'));
    expect(screen.getByText('Oregano')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('Mostrar sin compras (1)'));
    expect(screen.queryByText('Oregano')).toBeNull();
  });
  test('the toggle is not offered when every item has purchases', async () => {
    respond({ ...payload, rows: payload.rows.filter(r => r.estado !== 'sin_compras') });
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect(screen.queryByLabelText(/Mostrar sin compras/)).toBeNull();
  });
  test('follows the sibling tabs layout: padded page, centered capped card with a title, table fills the card', async () => {
    const { container } = render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('p-6');
    const card = root.firstElementChild as HTMLElement;
    expect(card.className).toContain('mx-auto');
    expect(card.className).toContain('max-w-7xl');
    expect(card.className).toContain('bg-white');
    expect(screen.getByRole('heading', { name: 'Precios de insumos' })).toBeTruthy();
    expect(container.querySelector('table')!.className).toContain('w-full');
  });
  test('loading, empty and error states keep the page padding', async () => {
    const { container, unmount } = render(<TabPreciosInsumos {...props} />);
    expect((container.firstElementChild as HTMLElement).className).toContain('p-6'); // loading
    await screen.findByText('Azucar');
    unmount();
    respond({ rows: [], descartados: [], loadedAtUtc: null });
    const empty = render(<TabPreciosInsumos {...props} />);
    expect(((await empty.findByText('Aún no hay datos cargados')).parentElement as HTMLElement).className + (await empty.findByText('Aún no hay datos cargados')).className).toContain('p-6');
  });
  test('null price renders "Sin datos", never $0', async () => {
    render(<TabPreciosInsumos {...props} />);
    await userEvent.click(await screen.findByLabelText('Mostrar sin compras (1)'));
    const row = (await screen.findByText('Oregano')).closest('tr')!;
    expect(row.textContent).toContain('Sin datos');
    expect(row.textContent).not.toContain('$0');
  });
  test('fixed estimate shows a Fijo badge', async () => {
    render(<TabPreciosInsumos {...props} />);
    expect((await screen.findByText('Agua')).closest('tr')!.textContent).toContain('Fijo');
  });
  test('compact table: one row per item (date in its own column), no horizontal scroll container', async () => {
    const { container } = render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect(container.querySelectorAll('thead th').length).toBe(8);
    expect(screen.getByText('2026-11-24').closest('td')!.textContent).toBe('2026-11-24');
    expect(container.innerHTML).not.toContain('overflow-x-auto');
  });
  test('inventory column: quantity with its unit, the stock unit when it differs, Sin datos when unknown', async () => {
    const rows = [
      { ...payload.rows[0], stock: { total: 1891, unit: 'KG', sameUnit: true, byWarehouse: [], coverageDays: null } },
      { ...payload.rows[3], stock: { total: 12, unit: 'UNID', sameUnit: false, byWarehouse: [], coverageDays: null } },
      { ...payload.rows[2], stock: null },
    ];
    respond({ ...payload, rows });
    render(<TabPreciosInsumos {...props} />);
    expect((await screen.findByText('Azucar')).closest('tr')!.textContent).toMatch(/1[.,]891 KG/);
    expect(screen.getByText('Bolsa 4 granos').closest('tr')!.textContent).toContain('12 UNID');
    expect(screen.getByText('Agua').closest('tr')!.textContent).toContain('Sin datos');
  });
  test('a tiny negative difference reads 0.0%, never -0.0%', async () => {
    respond({ ...payload, rows: [{ ...payload.rows[0], diffPct: -0.0004 }] });
    render(<TabPreciosInsumos {...props} />);
    const row = (await screen.findByText('Azucar')).closest('tr')!;
    expect(row.textContent).toContain('0.0%');
    expect(row.textContent).not.toContain('-0.0%');
    expect(row.textContent).not.toContain('+0.0%');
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
    await userEvent.type(screen.getByPlaceholderText('Buscar insumo…'), 'bols');
    await waitFor(() => expect(screen.queryByText('Azucar')).toBeNull());
    expect(screen.getByText('Bolsa 4 granos')).toBeTruthy();
  });
  test('export link points at the DWH xlsx format', async () => {
    render(<TabPreciosInsumos {...props} />);
    await screen.findByText('Azucar');
    expect(screen.getByText('Exportar a Excel').getAttribute('href')).toBe('/api/dwh/precios-insumos?format=xlsx');
  });
  test('shows the date of the last load', async () => {
    render(<TabPreciosInsumos {...props} />);
    expect(await screen.findByText(/Datos cargados el 2026-12-03/)).toBeTruthy();
  });
  test('expanding a row mounts its detail, collapsing removes it, several can be open', async () => {
    render(<TabPreciosInsumos {...props} />);
    const a = await screen.findByRole('button', { name: 'Ver detalle de Azucar' });
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('table', { name: 'Compras por proveedor' })).toBeNull();
    await userEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalle de Bolsa 4 granos' }));
    expect(screen.getAllByRole('table', { name: 'Compras por proveedor' }).length).toBe(2);
    await userEvent.click(a);
    expect(screen.getAllByRole('table', { name: 'Compras por proveedor' }).length).toBe(1);
  });
  test('an empty DWH says nothing has been loaded yet, without an alert', async () => {
    respond({ rows: [], descartados: [], loadedAtUtc: null });
    render(<TabPreciosInsumos {...props} />);
    expect(await screen.findByText('Aún no hay datos cargados')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  test('a failed request shows the error', async () => {
    respond({ error: 'Error al cargar precios de insumos' }, false);
    render(<TabPreciosInsumos {...props} />);
    expect((await screen.findByRole('alert')).textContent).toContain('Error al cargar precios de insumos');
  });
});
