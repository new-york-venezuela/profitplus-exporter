import { screen } from '../../../../../test/dom-setup';
import { afterEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MatrizView } from '@/lib/productos/matriz';

const { default: MatrizTable } = await import('../productos/matriz/matriz-table');

afterEach(cleanup);

// Rows: segmento X (open) > cliente Cadena 1 (2 sellers) > tiendas T1 (Juan), T2 (Ana); one sku column and one linea column.
const view: MatrizView = {
  rows: [
    { id: 's:X', level: 'segmento', label: 'Tipo X', depth: 0, expandable: true, open: true, sellers: [] },
    { id: 's:X|c:C1', level: 'cliente', label: 'Cadena 1', depth: 1, expandable: true, open: true, sellers: ['Ana', 'Juan'] },
    { id: 's:X|c:C1|t:T1', level: 'tienda', label: 'Tienda 1', depth: 2, expandable: false, open: false, sellers: ['Juan'], storeCode: 'T1' },
    { id: 's:X|c:C1|t:T2', level: 'tienda', label: 'Tienda 2', depth: 2, expandable: false, open: false, sellers: ['Ana'], storeCode: 'T2' },
  ],
  cols: [
    { id: 'l:Panes|sl:A|k:K1', level: 'sku', label: 'Pan 1', parentLabel: 'A', expandable: false, open: false, skuCode: 'K1' },
    { id: 'l:Panes|sl:A|k:K2', level: 'sku', label: 'Pan 2', parentLabel: 'A', expandable: false, open: false, skuCode: 'K2' },
    { id: 'l:Pizza|sl:P|k:K3', level: 'sku', label: 'Pizza', parentLabel: 'P', expandable: false, open: false, skuCode: 'K3' },
  ],
  cells: [
    [{ units: 14 }, { units: 9 }, { units: 0 }],
    [{ units: 14 }, { units: 9 }, { units: 0 }],
    [{ units: 3, expected: 12, flag: 'bajo' }, { units: 9, expected: null, flag: null }, { units: 0, expected: 8, flag: 'sin_compras' }],
    [{ units: 11, expected: 11, flag: null }, { units: 0 }, { units: 0 }],
  ],
  rowTotals: [23, 23, 12, 11], colTotals: [14, 9, 0], grandTotal: 23,
};

function renderTable() {
  const onToggleRow = mock((_id: string) => {});
  const onToggleCol = mock((_id: string) => {});
  render(<MatrizTable view={view} onToggleRow={onToggleRow} onToggleCol={onToggleCol} />);
  return { onToggleRow, onToggleCol };
}

describe('MatrizTable', () => {
  test('a flagged leaf shows icon and word, units and expected, and an aria-label with both numbers', () => {
    renderTable();
    expect(screen.getByText(/▼ bajo/)).toBeTruthy();
    const cell = screen.getByLabelText(/3 unidades, esperadas 12/);
    expect(cell.textContent).toContain('3');
    expect(cell.textContent).toContain('12');
  });

  test('a store with no purchases of an expected SKU shows "✕ sin compras"', () => {
    renderTable();
    expect(screen.getByText(/✕ sin compras/)).toBeTruthy();
    expect(screen.getByLabelText(/0 unidades, esperadas 8/)).toBeTruthy();
  });

  test('an expected value under 1 is shown as "<1", never as "/ 0"', () => {
    const small: MatrizView = {
      ...view,
      cells: view.cells.map((r, i) => (i === 3 ? [{ units: 5, expected: 0.3, flag: null }, r[1], r[2]] : r)),
    };
    render(<MatrizTable view={small} onToggleRow={() => {}} onToggleCol={() => {}} />);
    expect(screen.getByLabelText(/5 unidades, esperadas menos de 1/)).toBeTruthy();
    expect(screen.queryByText(/\/ 0$/)).toBeNull();
  });

  test('a leaf with null expected shows units and "Sin datos"', () => {
    renderTable();
    expect(screen.getAllByText('Sin datos')).toHaveLength(1);
  });

  test('a leaf that was not returned renders a neutral dot, not a flag', () => {
    renderTable();
    expect(screen.getAllByText('·').length).toBeGreaterThan(0);
  });

  test('rolled-up cells show units only (no icon, no expected)', () => {
    renderTable();
    const segRow = screen.getByText('Tipo X').closest('tr') as HTMLElement;
    expect(segRow.textContent).not.toMatch(/[▼✕]/);
    expect(segRow.textContent).not.toContain('/');
    expect(segRow.textContent).toContain('23');
  });

  test('expand buttons expose aria-expanded and call the toggle with the node id', async () => {
    const { onToggleRow } = renderTable();
    const btn = screen.getByRole('button', { name: /Contraer Cadena 1/ });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(btn);
    expect(onToggleRow).toHaveBeenCalledWith('s:X|c:C1');
  });

  test('the seller appears under a store name; a multi-seller cliente shows a count with names in the title', () => {
    renderTable();
    const t1 = screen.getByText('Tienda 1').closest('th') as HTMLElement;
    expect(t1.textContent).toContain('Juan');
    const multi = screen.getByText('2 vendedores');
    expect(multi.getAttribute('title')).toBe('Ana, Juan');
  });

  test('the total column and total row are present', () => {
    renderTable();
    expect(screen.getAllByText('Total').length).toBeGreaterThanOrEqual(2);
  });
});
