import { isHoliday, isWorkingDay } from '@/lib/seguimiento/month-pace';
import { addDays, parseIso } from '@/lib/seguimiento/iso-date';
import type { IsoDate } from './types';

const BAKE_WEEKDAYS = new Set([1, 3, 5]);
const weekday = (d: IsoDate): number => parseIso(d).getUTCDay();

export function nextBakeDate(today: IsoDate): IsoDate {
  let d = today;
  while (!BAKE_WEEKDAYS.has(weekday(d)) || isHoliday(d)) d = addDays(d, 1);
  return d;
}

export function defaultDeliveryDates(bake: IsoDate): IsoDate[] {
  const day = weekday(bake);
  const offsets = day === 1 || day === 3 ? [1, 2] : day === 5 ? [3] : [1];
  return offsets.map(n => addDays(bake, n)).filter(isWorkingDay);
}

export function windowDates(deliveryDate: IsoDate, through: IsoDate, dataFrom: IsoDate, n = 8): IsoDate[] {
  let d = through;
  while (weekday(d) !== weekday(deliveryDate)) d = addDays(d, -1);
  const out: IsoDate[] = [];
  for (; d >= dataFrom && out.length < n; d = addDays(d, -7)) if (!isHoliday(d)) out.push(d);
  return out;
}
