import { describe, expect, test } from 'bun:test';
import {
  buildMatrizView, canFilterBajo, NO_GROUP_LABEL,
  type ColLevel, type MatrizData, type RowLevel,
} from '../matriz';

const juan = { key: 1, name: 'Juan' };
const ana = { key: 2, name: 'Ana' };

// C1 (a chain) has stores in two segmentos (X and Y); C2 is a one-store chain; C3 has no segmento.
const DATA: MatrizData = {
  stores: [
    { code: 's1', name: 'Tienda 1', clienteId: 'C1', clienteName: 'Cadena 1', segmentCode: 'X', segmentName: 'Tipo X', seller: juan },
    { code: 's2', name: 'Tienda 2', clienteId: 'C1', clienteName: 'Cadena 1', segmentCode: 'Y', segmentName: 'Tipo Y', seller: ana },
    { code: 's3', name: 'Tienda 3', clienteId: 'C2', clienteName: 'Solo 2', segmentCode: 'X', segmentName: 'Tipo X', seller: juan },
    { code: 's4', name: 'Tienda 4', clienteId: 'C3', clienteName: 'Sin tipo', segmentCode: null, segmentName: null, seller: null },
  ],
  skus: [
    { code: 'k1', name: 'Pan 1', linea: 'Panes', sublinea: 'Pan A' },
    { code: 'k2', name: 'Pan 2', linea: 'Panes', sublinea: 'Pan B' },
    { code: 'k3', name: 'Pizza', linea: 'Pizza', sublinea: 'Pizza 12' },
  ],
  cells: [
    { store: 's1', sku: 'k1', units: 3, expected: 12 },   // 3 < 50% of 12 -> bajo
    { store: 's1', sku: 'k2', units: 10, expected: 10 },
    { store: 's2', sku: 'k1', units: 5, expected: null },  // no peers -> Sin datos
    { store: 's2', sku: 'k3', units: 0, expected: 8 },     // sin compras
    { store: 's3', sku: 'k1', units: 7, expected: 7 },
    { store: 's4', sku: 'k3', units: 4, expected: null },
  ],
};
const TOTAL = 3 + 10 + 5 + 0 + 7 + 4;

const view = (rowLevel: RowLevel, colLevel: ColLevel, extra: { openRows?: string[]; openCols?: string[]; soloBajo?: boolean } = {}) =>
  buildMatrizView(DATA, {
    rowLevel, colLevel,
    openRows: new Set(extra.openRows ?? []), openCols: new Set(extra.openCols ?? []),
    soloBajo: extra.soloBajo ?? false,
  });

describe('buildMatrizView roll-up', () => {
  const combos: [RowLevel, ColLevel][] = [
    ['segmento', 'linea'], ['cliente', 'sublinea'], ['tienda', 'sku'], ['segmento', 'sku'], ['tienda', 'linea'],
  ];
  for (const [r, c] of combos) {
    test(`grand total and every total add up at ${r} x ${c}`, () => {
      const v = view(r, c);
      expect(v.grandTotal).toBe(TOTAL);
      expect(v.colTotals.reduce((s, x) => s + x, 0)).toBe(TOTAL);
      // Top-level rows partition the stores, so their totals add up to the grand total.
      const top = v.rows.map((row, i) => ({ row, t: v.rowTotals[i] })).filter(x => x.row.depth === 0);
      expect(top.reduce((s, x) => s + x.t, 0)).toBe(TOTAL);
      // Each row's cells add up to its total.
      v.cells.forEach((cells, i) => expect(cells.reduce((s, x) => s + x.units, 0)).toBe(v.rowTotals[i]));
    });
  }

  test('a segmento row is the sum of its stores and a linea column the sum of its skus', () => {
    const v = view('segmento', 'linea');
    const rowX = v.rows.findIndex(r => r.id === 's:X');
    const colPanes = v.cols.findIndex(c => c.id === 'l:Panes');
    expect(v.rowTotals[rowX]).toBe(3 + 10 + 7); // s1 + s3
    expect(v.cells[rowX][colPanes].units).toBe(3 + 10 + 7);
    expect(v.colTotals[colPanes]).toBe(3 + 10 + 5 + 7);
  });
});

describe('buildMatrizView rows', () => {
  test('a casa matriz with stores in two segmentos appears under both with only that segmento\'s stores', () => {
    const v = view('tienda', 'linea');
    const ids = v.rows.map(r => r.id);
    expect(ids).toContain('s:X|c:C1');
    expect(ids).toContain('s:Y|c:C1');
    expect(ids).toContain('s:X|c:C1|t:s1');
    expect(ids).not.toContain('s:X|c:C1|t:s2');
    const c1x = v.rows.findIndex(r => r.id === 's:X|c:C1');
    const c1y = v.rows.findIndex(r => r.id === 's:Y|c:C1');
    expect(v.rowTotals[c1x]).toBe(13);
    expect(v.rowTotals[c1y]).toBe(5);
  });

  test('a one-store chain still shows a Cliente row with one Tienda child', () => {
    const ids = view('tienda', 'linea').rows.map(r => r.id);
    expect(ids).toContain('s:X|c:C2');
    expect(ids).toContain('s:X|c:C2|t:s3');
  });

  test('stores without segmento go under Sin grupo, sorted last', () => {
    const v = view('segmento', 'linea');
    const segs = v.rows.filter(r => r.level === 'segmento');
    expect(segs[segs.length - 1].label).toBe(NO_GROUP_LABEL);
  });

  test('opening a segmento row expands it one level beyond the selected level, and opening again collapses', () => {
    expect(view('segmento', 'linea').rows.map(r => r.id)).not.toContain('s:X|c:C1');
    const opened = view('segmento', 'linea', { openRows: ['s:X'] });
    expect(opened.rows.map(r => r.id)).toContain('s:X|c:C1');
    expect(opened.rows.find(r => r.id === 's:X')?.open).toBe(true);
    const collapsed = view('cliente', 'linea', { openRows: ['s:X'] });
    expect(collapsed.rows.map(r => r.id)).not.toContain('s:X|c:C1');
  });

  test('sellers: none on a segmento, distinct names on a cliente, one on a tienda', () => {
    const v = view('tienda', 'linea');
    expect(v.rows.find(r => r.id === 's:X')?.sellers).toEqual([]);
    expect(v.rows.find(r => r.id === 's:X|c:C1|t:s1')?.sellers).toEqual(['Juan']);
    const two = buildMatrizView({
      ...DATA, stores: DATA.stores.map(s => (s.code === 's3' ? { ...s, clienteId: 'C1', clienteName: 'Cadena 1', seller: ana } : s)),
    }, { rowLevel: 'cliente', colLevel: 'linea', openRows: new Set(), openCols: new Set(), soloBajo: false });
    expect(two.rows.find(r => r.id === 's:X|c:C1')?.sellers).toEqual(['Ana', 'Juan']);
  });

  test('rows sort by total units desc, ties by label', () => {
    const v = view('segmento', 'linea');
    const segs = v.rows.filter(r => r.level === 'segmento' && r.label !== NO_GROUP_LABEL).map(r => r.id);
    expect(segs).toEqual(['s:X', 's:Y']); // X = 20, Y = 5
  });
});

describe('buildMatrizView columns', () => {
  test('opening a linea replaces it by its sublineas', () => {
    const v = view('segmento', 'linea', { openCols: ['l:Panes'] });
    const ids = v.cols.map(c => c.id);
    expect(ids).not.toContain('l:Panes');
    expect(ids).toEqual(expect.arrayContaining(['l:Panes|sl:Pan A', 'l:Panes|sl:Pan B', 'l:Pizza']));
  });

  test('sku column ids and parent label', () => {
    const v = view('segmento', 'sku');
    const col = v.cols.find(c => c.id === 'l:Panes|sl:Pan A|k:k1');
    expect(col?.label).toBe('Pan 1');
    expect(col?.skuCode).toBe('k1');
  });
});

describe('flags only at Tienda x SKU', () => {
  test('leaf cells carry expected and flag; rolled-up cells carry units only', () => {
    const leaf = view('tienda', 'sku');
    const r = leaf.rows.findIndex(x => x.id === 's:X|c:C1|t:s1');
    const c = leaf.cols.findIndex(x => x.id === 'l:Panes|sl:Pan A|k:k1');
    expect(leaf.cells[r][c]).toEqual({ units: 3, expected: 12, flag: 'bajo' });
    const rZero = leaf.rows.findIndex(x => x.id === 's:Y|c:C1|t:s2');
    const cPizza = leaf.cols.findIndex(x => x.id === 'l:Pizza|sl:Pizza 12|k:k3');
    expect(leaf.cells[rZero][cPizza]).toEqual({ units: 0, expected: 8, flag: 'sin_compras' });
    const rNull = leaf.cells[rZero][c];
    expect(rNull).toEqual({ units: 5, expected: null, flag: null });

    for (const [rl, cl] of [['segmento', 'sku'], ['tienda', 'linea'], ['cliente', 'sublinea']] as [RowLevel, ColLevel][]) {
      const v = view(rl, cl);
      for (const cells of v.cells) for (const cell of cells) expect(Object.keys(cell)).toEqual(['units']);
    }
  });

  test('a store x sku pair that was not returned is units 0 with no expected', () => {
    const leaf = view('tienda', 'sku');
    const r = leaf.rows.findIndex(x => x.id === 's:X|c:C2|t:s3');
    const c = leaf.cols.findIndex(x => x.id === 'l:Pizza|sl:Pizza 12|k:k3');
    expect(leaf.cells[r][c]).toEqual({ units: 0 });
  });
});

describe('soloBajo', () => {
  test('keeps only stores and skus with at least one flagged cell at tienda x sku', () => {
    const v = view('tienda', 'sku', { soloBajo: true });
    const stores = v.rows.filter(r => r.level === 'tienda').map(r => r.storeCode).sort();
    const skus = v.cols.map(c => c.skuCode).sort();
    expect(stores).toEqual(['s1', 's2']); // s1 bajo on k1, s2 sin_compras on k3
    expect(skus).toEqual(['k1', 'k3']);
  });

  test('is ignored at any other level combination', () => {
    expect(view('segmento', 'sku', { soloBajo: true }).grandTotal).toBe(TOTAL);
    expect(view('tienda', 'linea', { soloBajo: true }).grandTotal).toBe(TOTAL);
  });

  test('canFilterBajo is true only for tienda x sku', () => {
    expect(canFilterBajo('tienda', 'sku')).toBe(true);
    expect(canFilterBajo('cliente', 'sku')).toBe(false);
    expect(canFilterBajo('tienda', 'sublinea')).toBe(false);
  });
});

describe('empty data', () => {
  test('returns an empty view without throwing', () => {
    const v = buildMatrizView({ stores: [], skus: [], cells: [] }, {
      rowLevel: 'segmento', colLevel: 'linea', openRows: new Set(), openCols: new Set(), soloBajo: false,
    });
    expect(v.rows).toEqual([]);
    expect(v.cols).toEqual([]);
    expect(v.grandTotal).toBe(0);
  });
});
