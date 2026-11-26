import { describe, test, expect } from 'bun:test';
import {
  RETENTION_RATE, expectedRetention, splitInvoice, monthsLate, lateBucket, weightedRetentionDso,
} from '../retentions';

describe('expectedRetention', () => {
  test('75% of IVA for agents', () => {
    expect(RETENTION_RATE).toBe(0.75);
    expect(expectedRetention(1.6, true)).toBe(1.2);
  });
  test('null (N/A) for non-agents and unknown IVA', () => {
    expect(expectedRetention(1.6, false)).toBeNull();
    expect(expectedRetention(null, true)).toBeNull();
  });
});

describe('splitInvoice', () => {
  const base = { subtotal: 110, vat: 1.6, isAgent: true };
  test('spec example: nothing received yet', () => {
    expect(splitInvoice({ ...base, saldo: 111.6, retentionReceived: 0 }))
      .toEqual({ expected: 1.2, received: 0, pending: 1.2, cash: 110.4, missing: true });
  });
  test('retención received leaves only cash', () => {
    const s = splitInvoice({ ...base, saldo: 110.4, retentionReceived: 1.2 });
    expect(s.pending).toBe(0);
    expect(s.cash).toBe(110.4);
    expect(s.missing).toBe(false);
  });
  test('non-agent: retención fields null, cash = saldo', () => {
    expect(splitInvoice({ ...base, isAgent: false, saldo: 111.6, retentionReceived: null }))
      .toEqual({ expected: null, received: null, pending: null, cash: 111.6, missing: false });
  });
  test('over-received retención never goes negative nor missing', () => {
    const s = splitInvoice({ ...base, saldo: 110.4, retentionReceived: 2 });
    expect(s.pending).toBe(0);
    expect(s.missing).toBe(false);
  });
  test('cash floors at 0 when saldo is below pending retención', () => {
    expect(splitInvoice({ ...base, saldo: 0.5, retentionReceived: 0 }).cash).toBe(0);
  });
  test('agent invoice with IVA 0 is not missing', () => {
    const s = splitInvoice({ subtotal: 50, vat: 0, isAgent: true, saldo: 50, retentionReceived: 0 });
    expect(s.expected).toBe(0);
    expect(s.missing).toBe(false);
  });
});

describe('monthsLate', () => {
  test('same month is on time', () => expect(monthsLate('2026-12-20', '2026-12-31')).toBe(0));
  test('crosses the year boundary', () => expect(monthsLate('2026-12-20', '2027-01-02')).toBe(1));
  test('counts month boundaries', () => expect(monthsLate('2026-03-31', '2026-06-01')).toBe(3));
  test('reference before invoice is 0', () => expect(monthsLate('2026-05-10', '2026-04-01')).toBe(0));
});

describe('lateBucket', () => {
  test('buckets', () => {
    expect(lateBucket(0)).toBe('en_plazo');
    expect(lateBucket(1)).toBe('1');
    expect(lateBucket(2)).toBe('2');
    expect(lateBucket(3)).toBe('3+');
    expect(lateBucket(9)).toBe('3+');
  });
});

describe('weightedRetentionDso', () => {
  test('amount weighted', () => {
    expect(weightedRetentionDso([{ received: 100, days: 10 }, { received: 300, days: 30 }])).toBe(25);
  });
  test('null with no data or zero amounts', () => {
    expect(weightedRetentionDso([])).toBeNull();
    expect(weightedRetentionDso([{ received: 0, days: 5 }])).toBeNull();
  });
});
