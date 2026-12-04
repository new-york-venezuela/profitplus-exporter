import { describe, expect, test } from 'bun:test';
import type { MatrizView } from '@/lib/productos/matriz';
import { matrizToCsv } from '../matriz-csv';

const view: MatrizView = {
  rows: [
    { id: 's:X', level: 'segmento', label: 'Tipo X', depth: 0, expandable: true, open: true, sellers: [] },
    { id: 's:X|t:T1', level: 'tienda', label: 'Tienda "uno"', depth: 1, expandable: false, open: false, sellers: ['Juan'], storeCode: 'T1' },
  ],
  cols: [
    { id: 'k1', level: 'sku', label: 'Pan 1', expandable: false, open: false, skuCode: 'K1' },
    { id: 'k2', level: 'sku', label: 'Pizza', expandable: false, open: false, skuCode: 'K2' },
  ],
  cells: [
    [{ units: 3 }, { units: 0 }],
    [{ units: 3, expected: 12, flag: 'bajo' }, { units: 0, expected: 8, flag: 'sin_compras' }],
  ],
  rowTotals: [3, 3], colTotals: [3, 0], grandTotal: 3,
};

describe('matrizToCsv', () => {
  const lines = matrizToCsv(view).replace('﻿', '').split('\r\n');

  test('starts with a UTF-8 BOM and one header row', () => {
    expect(matrizToCsv(view).startsWith('﻿')).toBe(true);
    expect(lines[0]).toBe('Nivel,Fila,Vendedor,Pan 1,Pizza,Total,Alertas');
    expect(lines).toHaveLength(4); // header + 2 rows + total
  });

  test('visible rows carry units, seller and total; quotes are escaped', () => {
    expect(lines[1]).toBe('segmento,Tipo X,,3,0,3,');
    expect(lines[2].startsWith('tienda,"Tienda ""uno""",Juan,3,0,3,')).toBe(true);
  });

  test('flagged leaf cells go in their own Alertas column, rolled-up rows have none', () => {
    expect(lines[2]).toContain('Pan 1: ▼ bajo (3/12)');
    expect(lines[2]).toContain('Pizza: ✕ sin compras (0/8)');
    expect(lines[1].endsWith(',')).toBe(true);
  });

  test('the last line is the grand total row', () => {
    expect(lines[3]).toBe('total,Total,,3,0,3,');
  });
});
