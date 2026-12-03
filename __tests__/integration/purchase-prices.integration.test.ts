// Read-only live check against the current ERP (excluded from `test`/`test:unit`): bun run test:purchase-prices-erp
import { afterAll, describe, expect, test } from 'bun:test';
import { getPool } from '@/lib/db/mssql';
import { fetchPurchaseLines, fetchUsdRates } from '@/lib/purchase-prices/erp-reader';
import { buildRateLookup } from '@/lib/purchase-prices/rates';
import { priceLineUsd } from '@/lib/purchase-prices/rules';

describe('purchase prices against the live ERP', async () => {
  const pool = await getPool();
  const lines = await fetchPurchaseLines(pool, 'actual');
  const rateFor = buildRateLookup({ actual: await fetchUsdRates(pool), legacy: [] });
  afterAll(() => pool.close());

  test('USD invoice (Aveiro flour, doc 003151 line 1) prices at cost_unit_om = cost_unit / tasa', () => {
    const l = lines.find(x => x.docNum === '003151' && x.renglon === 1)!;
    expect(l.coMone).toBe('USD');
    const priced = priceLineUsd(l, rateFor);
    if (!('priceUsd' in priced)) throw new Error(`unpriced: ${priced.reason}`);
    expect(priced.priceUsd).toBeCloseTo(0.77778, 4);
    expect(l.costUnitBsd / 916.65).toBeCloseTo(priced.priceUsd, 3);
  });

  test('BSD invoice prices at cost_unit / saTasa on the invoice date', () => {
    const l = lines.find(x => x.coArt === '0000068' && x.fecEmis === '2026-11-24' && x.coMone === 'BSD')!;
    const rate = rateFor('actual', l.fecEmis)!;
    expect(rate).toBeGreaterThan(100);
    const priced = priceLineUsd(l, rateFor);
    if (!('priceUsd' in priced)) throw new Error(`unpriced: ${priced.reason}`);
    expect(priced.priceUsd).toBeCloseTo(l.costUnitBsd / rate, 10);
    expect(priced.priceUsd).toBeGreaterThan(0.5);
    expect(priced.priceUsd).toBeLessThan(5);
  });
});
