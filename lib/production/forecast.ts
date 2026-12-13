import { addDays } from '@/lib/seguimiento/iso-date';
import { windowDates } from './calendar';
import type { Customer, IsoDate, SaleDay, SuggestedLine } from './types';

export interface SuggestInput {
  customers: Customer[]; sales: SaleDay[]; skus: string[]; deliveryDates: IsoDate[]; through: IsoDate; dataFrom: IsoDate;
}

const CONSIGNMENT_DAYS = 56;
const CONSIGNMENT_DIVISOR = 8 * 5; // 8 weeks, 5 delivery weekdays

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** customer -> date -> sku -> units */
type Index = Map<string, Map<IsoDate, Map<string, number>>>;

function index(sales: SaleDay[]): Index {
  const out: Index = new Map();
  for (const s of sales) {
    const byDate = out.get(s.customerCode) ?? new Map<IsoDate, Map<string, number>>();
    const bySku = byDate.get(s.date) ?? new Map<string, number>();
    bySku.set(s.sku, (bySku.get(s.sku) ?? 0) + s.units);
    byDate.set(s.date, bySku);
    out.set(s.customerCode, byDate);
  }
  return out;
}

export function suggest(input: SuggestInput): SuggestedLine[] {
  const { skus, deliveryDates, through, dataFrom } = input;
  const byCustomer = index(input.sales);
  const active = input.customers.filter(c => !c.inactive);
  const retail = active.filter(c => c.consignmentRoot === null);

  const days = deliveryDates.map(date => {
    const window = windowDates(date, through, dataFrom);
    const needed = Math.ceil(window.length / 2);
    const regulars = new Set(window.length === 0 ? [] : retail
      .filter(c => window.filter(d => byCustomer.get(c.code)?.has(d)).length >= needed)
      .map(c => c.code));
    return { date, window, regulars };
  });

  const lines: SuggestedLine[] = [];
  const queued = retail.filter(c => days.some(d => d.regulars.has(c.code)));
  for (const c of queued) {
    const history = byCustomer.get(c.code);
    for (const { date, window, regulars } of days) {
      const invoiced = window.filter(d => history?.has(d));
      for (const sku of skus) {
        const units = regulars.has(c.code) ? invoiced.map(d => history!.get(d)!.get(sku) ?? 0) : [];
        const average = units.length ? units.reduce((t, u) => t + u, 0) / units.length : null;
        lines.push({
          lineType: 'regular', customerCode: c.code, sku, deliveryDate: date,
          suggested: Math.round(average ?? 0), average, median: units.length ? median(units) : null,
        });
      }
    }
  }

  for (const { date, window, regulars } of days) {
    for (const sku of skus) {
      let units = 0;
      for (const c of retail) {
        if (regulars.has(c.code)) continue;
        for (const d of window) units += byCustomer.get(c.code)?.get(d)?.get(sku) ?? 0;
      }
      lines.push({ lineType: 'otros', customerCode: '', sku, deliveryDate: date, suggested: window.length ? Math.round(units / window.length) : 0 });
    }
  }

  const chains = new Map<string, string[]>();
  for (const c of active) {
    if (c.consignmentRoot) chains.set(c.consignmentRoot.code, [...(chains.get(c.consignmentRoot.code) ?? []), c.code]);
  }
  const since = addDays(through, -(CONSIGNMENT_DAYS - 1));
  for (const [root, codes] of chains) {
    for (const sku of skus) {
      let units = 0;
      for (const code of codes) {
        for (const [d, bySku] of byCustomer.get(code) ?? []) if (d >= since && d <= through) units += bySku.get(sku) ?? 0;
      }
      const suggested = Math.round(units / CONSIGNMENT_DIVISOR);
      for (const date of deliveryDates) lines.push({ lineType: 'consignacion', customerCode: root, sku, deliveryDate: date, suggested });
    }
  }
  return lines;
}
