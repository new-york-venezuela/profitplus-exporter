import { describe, expect, test } from 'bun:test';
import { buildRateLookup } from '../rates';

describe('buildRateLookup', () => {
  const rateFor = buildRateLookup({
    actual: [{ date: '2026-04-01', rate: 500 }, { date: '2026-04-10', rate: 520 }],
    legacy: [{ date: '2026-03-01', rate: 440 }, { date: '2026-03-13', rate: 443.26 }],
  });
  test('latest on or before the date in the own table', () => {
    expect(rateFor('actual', '2026-04-09')).toBe(500);
    expect(rateFor('actual', '2026-04-10')).toBe(520);
    expect(rateFor('legacy', '2026-03-20')).toBe(443.26);
  });
  test('date before own table falls back to the other table', () => {
    expect(rateFor('actual', '2026-03-05')).toBe(440);
  });
  test('no rate anywhere is null', () => {
    expect(rateFor('legacy', '2026-02-01')).toBeNull();
    expect(buildRateLookup({ actual: [], legacy: [] })('actual', '2026-01-01')).toBeNull();
  });
});
