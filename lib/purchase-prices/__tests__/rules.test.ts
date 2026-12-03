import { describe, expect, test } from 'bun:test';
import { addDaysKey } from '@/lib/dates';
import {
  chooseSource,
  filterLines,
  lastPurchase,
  perPieceUsd,
  priceLineUsd,
  windowAverage,
} from '../rules';
import type { PricedLine, PurchaseLine, RateFor } from '../types';

function line(over: Partial<PurchaseLine> = {}): PurchaseLine {
  return {
    source: 'actual',
    docNum: 'D1',
    renglon: 1,
    coArt: '0000068',
    artDes: 'Azucar',
    coUni: 'KG',
    coMone: 'BSD',
    fecEmis: '2026-11-24',
    costUnitBsd: 1000,
    costUnitOm: null,
    quantity: 150,
    supplier: null,
    ...over,
  };
}
function priced(over: Partial<PricedLine> = {}): PricedLine {
  return { ...line(), priceUsd: 1, ...over };
}
const rate1000: RateFor = () => 1000;
const noRate: RateFor = () => null;

describe('addDaysKey', () => {
  test('moves a YYYY-MM-DD key across month boundaries', () => {
    expect(addDaysKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysKey('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('priceLineUsd', () => {
  test('USD invoice uses cost_unit_om', () => {
    expect(priceLineUsd(line({ coMone: 'USD', costUnitOm: 0.77778 }), noRate)).toEqual({ priceUsd: 0.77778 });
  });
  test('legacy US$ invoice uses cost_unit_om', () => {
    expect(priceLineUsd(line({ source: 'legacy', coMone: 'US$', costUnitOm: 0.9 }), noRate)).toEqual({ priceUsd: 0.9 });
  });
  test('BSD invoice divides cost_unit by the rate', () => {
    expect(priceLineUsd(line({ costUnitBsd: 1674 }), () => 930)).toEqual({ priceUsd: 1674 / 930 });
  });
  test('USD invoice with null or 0 cost_unit_om is sin_tasa, never 0', () => {
    expect(priceLineUsd(line({ coMone: 'USD', costUnitOm: null }), rate1000)).toEqual({ reason: 'sin_tasa' });
    expect(priceLineUsd(line({ coMone: 'USD', costUnitOm: 0 }), rate1000)).toEqual({ reason: 'sin_tasa' });
  });
  test('BS currency is moneda', () => {
    expect(priceLineUsd(line({ coMone: 'BS' }), rate1000)).toEqual({ reason: 'moneda' });
  });
  test('legacy invoice before 2021-10-01 is fecha', () => {
    expect(priceLineUsd(line({ source: 'legacy', fecEmis: '2021-09-30' }), rate1000)).toEqual({ reason: 'fecha' });
  });
  test('missing rate is sin_tasa', () => {
    expect(priceLineUsd(line(), noRate)).toEqual({ reason: 'sin_tasa' });
  });
});

describe('filterLines', () => {
  const normal = [1, 1.1, 0.9].map((p, i) => line({ docNum: `N${i}`, costUnitBsd: p * 1000 }));
  test('unit mismatch is discarded as unidad', () => {
    const r = filterLines([line({ coUni: 'SAC' })], 'KG', rate1000);
    expect(r.accepted).toHaveLength(0);
    expect(r.discarded[0].reason).toBe('unidad');
  });
  test('line worth under 0.25 USD is atipica (stray charge line)', () => {
    const r = filterLines([...normal, line({ docNum: 'X', quantity: 1, costUnitBsd: 20 })], 'KG', rate1000);
    expect(r.discarded.map(d => [d.line.docNum, d.reason])).toEqual([['X', 'atipica']]);
  });
  test('small genuine quantity at a real price is kept', () => {
    const r = filterLines([line({ docNum: 'P', quantity: 0.43, costUnitBsd: 35000 })], 'KG', rate1000);
    expect(r.accepted.map(l => l.docNum)).toEqual(['P']);
  });
  test('quantity 1 UNID line at a real price is kept', () => {
    const r = filterLines([line({ coUni: 'UNID', quantity: 1, costUnitBsd: 1000 })], 'UNID', rate1000);
    expect(r.accepted).toHaveLength(1);
  });
  test('price far above 5x the median is atipica', () => {
    const r = filterLines([...normal, line({ docNum: 'HI', costUnitBsd: 9000 })], 'KG', rate1000);
    expect(r.discarded.map(d => d.line.docNum)).toEqual(['HI']);
    expect(r.discarded[0].reason).toBe('atipica');
  });
  test('fewer than 3 priced lines skips the median rule', () => {
    const r = filterLines([line({ docNum: 'A', costUnitBsd: 1000 }), line({ docNum: 'B', costUnitBsd: 9000 })], 'KG', rate1000);
    expect(r.accepted).toHaveLength(2);
  });
  test('price failures carry their reason', () => {
    const r = filterLines([line()], 'KG', noRate);
    expect(r.discarded[0].reason).toBe('sin_tasa');
  });
});

describe('chooseSource', () => {
  test('any actual wins', () => {
    expect(chooseSource([priced({ source: 'legacy' }), priced({ source: 'actual' })])).toBe('actual');
  });
  test('only legacy', () => {
    expect(chooseSource([priced({ source: 'legacy' })])).toBe('legacy');
  });
  test('empty is null', () => {
    expect(chooseSource([])).toBeNull();
  });
});

describe('lastPurchase', () => {
  test('latest date wins', () => {
    expect(lastPurchase([priced({ fecEmis: '2026-10-01', docNum: 'a' }), priced({ fecEmis: '2026-11-01', docNum: 'b' })])?.docNum).toBe('b');
  });
  test('same date and document: higher renglon wins', () => {
    expect(lastPurchase([priced({ renglon: 2, docNum: 'x' }), priced({ renglon: 5, docNum: 'x' })])?.renglon).toBe(5);
  });
  test('same date and renglon on different documents: higher docNum wins, whatever the input order', () => {
    const a = priced({ docNum: '003100', renglon: 1 });
    const b = priced({ docNum: '003101', renglon: 1 });
    expect(lastPurchase([a, b])?.docNum).toBe('003101');
    expect(lastPurchase([b, a])?.docNum).toBe('003101');
  });
  test('document number outranks renglon on the same date', () => {
    expect(lastPurchase([priced({ docNum: '003100', renglon: 5 }), priced({ docNum: '003101', renglon: 1 })])?.docNum).toBe('003101');
  });
  test('empty is null', () => {
    expect(lastPurchase([])).toBeNull();
  });
});

describe('windowAverage', () => {
  const last = priced({ fecEmis: '2026-11-24', quantity: 100, priceUsd: 1 });
  test('only the 60 days ending at last are counted', () => {
    const lines = [last, priced({ fecEmis: addDaysKey('2026-11-24', -30), quantity: 100, priceUsd: 3 }), priced({ fecEmis: addDaysKey('2026-11-24', -61), quantity: 100, priceUsd: 99 })];
    expect(windowAverage(lines, last).count).toBe(2);
  });
  test('weights by quantity', () => {
    const lines = [priced({ fecEmis: '2026-11-24', quantity: 100, priceUsd: 1 }), priced({ fecEmis: '2026-11-10', quantity: 300, priceUsd: 2 })];
    expect(windowAverage(lines, lines[0])).toEqual({ avgUsd: 1.75, count: 2 });
  });
  test('single purchase equals last', () => {
    expect(windowAverage([last], last)).toEqual({ avgUsd: 1, count: 1 });
  });
});

describe('perPieceUsd', () => {
  const base = { unidad: 'KG' as const, gramosPorPieza: null, unidadesPorPaquete: null };
  test('grams per piece on a KG item', () => {
    expect(perPieceUsd(8, { ...base, gramosPorPieza: 4 })).toBeCloseTo(0.032, 10);
  });
  test('units per pack', () => {
    expect(perPieceUsd(25, { ...base, unidad: 'UNID', unidadesPorPaquete: 500 })).toBeCloseTo(0.05, 10);
  });
  test('no data is null', () => {
    expect(perPieceUsd(8, base)).toBeNull();
  });
  test('null price is null', () => {
    expect(perPieceUsd(null, { ...base, gramosPorPieza: 4 })).toBeNull();
  });
});
