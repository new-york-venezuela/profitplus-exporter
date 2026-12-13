import { windowDates } from './calendar';
import type { Buyer, Customer, IsoDate, SaleDay, SuggestedItem } from './types';

/**
 * One number per product per bake: the average of what went out to everyone on the same delivery weekdays over the last
 * 8 weeks. A "period" is one past week's worth of those weekdays.
 */
export const PERIODS = 8;
const MIN_TESTS = 4;

export interface ForecastInput {
  customers: Customer[]; sales: SaleDay[]; skus: string[]; deliveryDates: IsoDate[]; through: IsoDate; dataFrom: IsoDate;
}

const sum = (values: number[]) => values.reduce((t, v) => t + v, 0);
const mean = (values: number[]) => (values.length ? sum(values) / values.length : 0);

/** The last 8 periods against the 8 before each of them. Null when there is too little to judge: never 0. */
export function typicalError(periods: number[]): number | null {
  const errors: number[] = [];
  for (let i = Math.max(1, periods.length - PERIODS); i < periods.length; i++) {
    if (periods[i] <= 0) continue;
    const predicted = Math.round(mean(periods.slice(Math.max(0, i - PERIODS), i)));
    errors.push(Math.abs(predicted - periods[i]) / periods[i]);
  }
  return errors.length < MIN_TESTS ? null : mean(errors);
}

/** Weekdays of each past period, oldest first. */
function periodsOf(input: ForecastInput, count: number): IsoDate[][] {
  const windows = input.deliveryDates.map(d => windowDates(d, input.through, input.dataFrom, count));
  const length = Math.min(...windows.map(w => w.length));
  return Array.from({ length }, (_, i) => windows.map(w => w[length - 1 - i]));
}

export const periodDates = (input: ForecastInput): IsoDate[] => periodsOf(input, PERIODS).map(days => days[0]);

export function forecast(input: ForecastInput): SuggestedItem[] {
  const history = periodsOf(input, PERIODS * 2); // twice the window, to measure the error
  const periodOf = new Map(history.flatMap((days, i) => days.map(d => [d, i] as const)));
  const shown = Math.min(PERIODS, history.length);
  const byCode = new Map(input.customers.filter(c => !c.inactive).map(c => [c.code, c]));

  return input.skus.map(sku => {
    const buyers = new Map<string, Buyer & { all: number[] }>();
    for (const s of input.sales) {
      const i = periodOf.get(s.date);
      const customer = byCode.get(s.customerCode);
      if (s.sku !== sku || i === undefined || !customer) continue;
      const chain = customer.consignmentRoot;
      const code = chain?.code ?? customer.code;
      let buyer = buyers.get(code);
      if (!buyer) {
        buyer = {
          code, name: chain?.name ?? customer.name, sellerName: (byCode.get(code) ?? customer).sellerName,
          units: [], all: history.map(() => 0),
        };
        buyers.set(code, buyer);
      }
      buyer.all[i] += s.units;
    }
    const all = history.map((_, i) => sum([...buyers.values()].map(b => b.all[i])));
    const periods = all.slice(all.length - shown);
    return {
      sku, periods, suggested: Math.round(mean(periods)), error: typicalError(all),
      buyers: [...buyers.values()]
        .map(({ all: units, ...b }) => ({ ...b, units: units.slice(units.length - shown) }))
        .filter(b => sum(b.units) > 0)
        .sort((a, b) => sum(b.units) - sum(a.units) || a.name.localeCompare(b.name)),
    };
  });
}
