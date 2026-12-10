import { describe, expect, test } from 'bun:test';
import { countWorkingDays, isWorkingDay, monthPace, projectToMonth } from '../month-pace';

describe('isWorkingDay', () => {
  test('weekends are not working days', () => {
    expect(isWorkingDay('2026-12-12')).toBe(false); // Saturday
    expect(isWorkingDay('2026-12-13')).toBe(false); // Sunday
  });
  test('Venezuelan holidays on weekdays are not working days', () => {
    expect(isWorkingDay('2026-12-24')).toBe(true); // not in the calendar
    expect(isWorkingDay('2026-12-25')).toBe(false);
    expect(isWorkingDay('2027-01-01')).toBe(false);
    expect(isWorkingDay('2026-04-02')).toBe(false); // Jueves Santo
    expect(isWorkingDay('2027-02-09')).toBe(false); // Martes de Carnaval
  });
  test('ordinary weekdays are working days', () => {
    expect(isWorkingDay('2026-12-23')).toBe(true);
    expect(isWorkingDay('2027-01-11')).toBe(true);
  });
});

describe('monthPace with holidays', () => {
  test('December 2026 skips the 25th', () => {
    // 23 weekdays in Dec 2026, minus Dec 25
    expect(countWorkingDays('2026-12-01', '2026-12-31')).toBe(22);
    const pace = monthPace('2026-12', '2026-12-30');
    expect(pace.workingDaysInMonth).toBe(22);
    expect(pace.workingDaysElapsed).toBe(21);
  });
  test('January 2027 skips the 1st and the Jan 2-10 vacation', () => {
    expect(monthPace('2027-01', '2027-01-31').workingDaysInMonth).toBe(15);
  });
  test('projection uses holiday-aware days', () => {
    const pace = monthPace('2026-12', '2026-12-23');
    expect(projectToMonth(100, pace)).toBeCloseTo((100 * 22) / pace.workingDaysElapsed);
  });
});
