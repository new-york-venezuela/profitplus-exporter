import { describe, test, expect } from 'bun:test';
import { defaultDeliveryDates, nextBakeDate, windowDates } from '../calendar';

describe('production calendar', () => {
  test('next bake day on or after today', () => {
    expect(nextBakeDate('2026-12-13')).toBe('2026-12-14');
    expect(nextBakeDate('2026-12-14')).toBe('2026-12-14');
    expect(nextBakeDate('2026-12-25')).toBe('2026-12-28'); // Friday holiday
  });
  test('default delivery dates per bake day', () => {
    expect(defaultDeliveryDates('2026-12-14')).toEqual(['2026-12-15', '2026-12-16']);
    expect(defaultDeliveryDates('2026-12-16')).toEqual(['2026-12-17', '2026-12-18']);
    expect(defaultDeliveryDates('2026-12-18')).toEqual(['2026-12-21']);
    expect(defaultDeliveryDates('2026-12-15')).toEqual(['2026-12-16']);
  });
  test('holidays are dropped, not replaced', () => {
    expect(defaultDeliveryDates('2026-12-23')).toEqual(['2026-12-24']);
  });
  test('window: last 8 same weekdays through the given date, newest first', () => {
    const w = windowDates('2026-12-15', '2026-12-12', '2026-01-01');
    expect(w).toHaveLength(8);
    expect(w[0]).toBe('2026-12-08');
    expect(w[7]).toBe('2026-10-20');
  });
  test('window skips holidays and respects the first day with data', () => {
    expect(windowDates('2027-01-01', '2026-12-31', '2026-12-20')).toEqual([]);
    expect(windowDates('2026-12-15', '2026-12-12', '2026-12-01')).toEqual(['2026-12-08', '2026-12-01']);
  });
});
