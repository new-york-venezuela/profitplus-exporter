import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';

dayjs.extend(utc);
dayjs.extend(timezone);

export interface DateRange {
  startDate: string;  // YYYY-MM-DD
  endDate:   string;  // YYYY-MM-DD
}

/**
 * Returns the first and last day of the month preceding `today`.
 * Default: uses the real current date.
 */
export function getPreviousMonthRange(today: Date = new Date()): DateRange {
  const year  = today.getFullYear();
  const month = today.getMonth(); // 0-indexed (0 = January)

  const prevYear  = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 12 : month; // 1-indexed

  const mm       = String(prevMonth).padStart(2, '0');
  const lastDay  = new Date(prevYear, prevMonth, 0).getDate(); // day-0 trick
  const dd       = String(lastDay).padStart(2, '0');

  return {
    startDate: `${prevYear}-${mm}-01`,
    endDate:   `${prevYear}-${mm}-${dd}`,
  };
}

/** Validates and returns a YYYY-MM-DD string, or null if invalid. */
export function parseDate(value: string | null): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value;
}

export function formatDate(date: unknown): string {
    // This function forces JS to parse the string as is, avoiding timezone
    // offset issues. e.g: a string stored as 2026-06-01 00:00:00 is shown as 2026-05-31 20:00:00
    // in servers or computers running in UTC-4
    return dayjs.utc(date as string).format("YYYY-MM-DD");
}

/** Adds whole days to a YYYY-MM-DD key (UTC arithmetic, no time zone drift). */
export function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
