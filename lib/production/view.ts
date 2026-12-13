import { addDays } from '@/lib/seguimiento/iso-date';
import { isWorkingDay } from '@/lib/seguimiento/month-pace';
import type { IsoDate, Plan } from './types';

export const oneDecimal = (n: number): string => n.toLocaleString('es-VE', { maximumFractionDigits: 1 });
export const average = (units: number[]): number => (units.length ? units.reduce((t, v) => t + v, 0) / units.length : 0);

/** One message per seller from the marked rows. */
export function noticesOf(plan: Plan): { sellerName: string; text: string }[] {
  const skuName = new Map(plan.skus.map(s => [s.code, s.name]));
  const bySeller = new Map<string, string[]>();
  for (const flag of plan.flags) {
    const opportunity = plan.opportunities.find(o => o.customerCode === flag.customerCode && o.sku === flag.sku);
    const buyer = plan.items.find(i => i.sku === flag.sku)?.buyers.find(b => b.code === flag.customerCode);
    const who = opportunity ?? buyer;
    if (!who) continue;
    const detail = opportunity
      ? `pide ${opportunity.weekly}, tiendas similares ${opportunity.similar ?? 'Sin datos'}`
      : `promedio ${oneDecimal(average(buyer!.units))} por horneado`;
    bySeller.set(who.sellerName, [...(bySeller.get(who.sellerName) ?? []),
      `• ${who.name}: ${skuName.get(flag.sku) ?? flag.sku}, ${detail}`]);
  }
  return [...bySeller].sort(([a], [b]) => a.localeCompare(b))
    .map(([sellerName, lines]) => ({ sellerName, text: `Oportunidades para esta semana:\n${lines.join('\n')}` }));
}

/** Working days strictly between the last loaded sale and today. */
export function staleDays(dataThrough: IsoDate, today: IsoDate): number {
  let n = 0;
  for (let d = addDays(dataThrough, 1); d < today; d = addDays(d, 1)) if (isWorkingDay(d)) n++;
  return n;
}
