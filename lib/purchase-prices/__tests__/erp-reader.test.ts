import { describe, expect, test } from 'bun:test';
import { toPurchaseLine } from '../erp-reader';

describe('toPurchaseLine', () => {
  const row = {
    doc_num: 'C0001   ', reng_num: 3, co_art: '0000068 ', art_des: 'Azúcar  ', co_uni: 'KG  ',
    co_mone: 'USD ', fec_emis: new Date('2026-11-24T00:00:00.000Z'), cost_unit: 712.95,
    cost_unit_om: 0.77778, total_art: 1350, supplier: 'Aveiro  ',
  };
  test('trims strings and maps fields', () => {
    expect(toPurchaseLine(row, 'actual')).toEqual({
      source: 'actual', docNum: 'C0001', renglon: 3, coArt: '0000068', artDes: 'Azúcar', coUni: 'KG', coMone: 'USD',
      fecEmis: '2026-11-24', costUnitBsd: 712.95, costUnitOm: 0.77778, quantity: 1350, supplier: 'Aveiro',
    });
  });
  test('date uses UTC parts, not local time', () => {
    expect(toPurchaseLine({ ...row, fec_emis: new Date('2026-01-06T23:30:00.000Z') }, 'legacy').fecEmis).toBe('2026-01-06');
  });
  test('null cost_unit_om and supplier stay null', () => {
    const l = toPurchaseLine({ ...row, cost_unit_om: null, supplier: null }, 'actual');
    expect(l.costUnitOm).toBeNull();
    expect(l.supplier).toBeNull();
  });
});
