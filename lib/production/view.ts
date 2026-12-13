import { addDays } from '@/lib/seguimiento/iso-date';
import { isWorkingDay } from '@/lib/seguimiento/month-pace';
import type { IsoDate, Plan } from './types';

export interface QueueItem { code: string; name: string; sellerName: string; reviewed: boolean; hasOpportunity: boolean }
export interface TotalCell { regular: number; otros: number; consignacion: number; total: number }
export interface TotalRow { sku: string; name: string; byDate: Record<IsoDate, TotalCell>; total: number; error: number | null }

export function queueOf(plan: Plan): QueueItem[] {
  return plan.customers
    .map(c => ({ code: c.code, name: c.name, sellerName: c.sellerName, reviewed: c.reviewed, hasOpportunity: c.context.some(x => x.opportunity) }))
    .sort((a, b) => Number(a.reviewed) - Number(b.reviewed) || Number(b.hasOpportunity) - Number(a.hasOpportunity) || a.name.localeCompare(b.name));
}

export function totalsOf(plan: Plan): TotalRow[] {
  return plan.skus.map(({ code, name }) => {
    const byDate: Record<IsoDate, TotalCell> = Object.fromEntries(
      plan.deliveryDates.map(d => [d, { regular: 0, otros: 0, consignacion: 0, total: 0 }]));
    let total = 0;
    for (const l of plan.lines) {
      const cell = l.sku === code ? byDate[l.deliveryDate] : undefined;
      if (!cell) continue;
      cell[l.lineType] += l.final;
      cell.total += l.final;
      total += l.final;
    }
    return { sku: code, name, byDate, total, error: plan.errors[code] ?? null };
  });
}

export function noticesOf(plan: Plan): { sellerName: string; text: string }[] {
  const skuName = new Map(plan.skus.map(s => [s.code, s.name]));
  const bySeller = new Map<string, string[]>();
  for (const flag of plan.flags) {
    const c = plan.customers.find(x => x.code === flag.customerCode);
    const ctx = c?.context.find(x => x.sku === flag.sku);
    if (!c || !ctx) continue;
    const similar = ctx.similar === null ? 'Sin datos' : String(ctx.similar);
    bySeller.set(c.sellerName, [...(bySeller.get(c.sellerName) ?? []),
      `• ${c.name}: ${skuName.get(flag.sku) ?? flag.sku}, pide ${ctx.weekly}, tiendas similares ${similar}`]);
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
