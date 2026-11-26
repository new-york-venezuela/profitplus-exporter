import { describe, test, expect } from 'bun:test';
import { sumAmounts } from '../money';

describe('sumAmounts (each item converted at its own rate)', () => {
  test('D007970: Bs at the invoice-date rate gives the ERP dollar figures', () => {
    expect(sumAmounts([{ bs: 118811.86, rate: 473.92 }])).toEqual({ bs: 118811.86, usd: 250.7 });
    expect(sumAmounts([{ bs: 3450.14, rate: 473.92 }])).toEqual({ bs: 3450.14, usd: 7.28 });
    expect(sumAmounts([{ bs: 2587.61, rate: 473.92 }])).toEqual({ bs: 2587.61, usd: 5.46 });
  });
  test('different rates are converted per item, not with one blended rate', () => {
    expect(sumAmounts([{ bs: 100, rate: 10 }, { bs: 300, rate: 30 }])).toEqual({ bs: 400, usd: 20 });
  });
  test('a non-zero amount with no usable rate makes USD null (Sin datos), never a partial sum', () => {
    expect(sumAmounts([{ bs: 100, rate: 10 }, { bs: 50, rate: null }]).usd).toBeNull();
    expect(sumAmounts([{ bs: 50, rate: 0 }]).usd).toBeNull();
  });
  test('a zero amount needs no rate; an empty set is zero', () => {
    expect(sumAmounts([{ bs: 0, rate: null }])).toEqual({ bs: 0, usd: 0 });
    expect(sumAmounts([])).toEqual({ bs: 0, usd: 0 });
  });
});
