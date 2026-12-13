import { buildPeerContext, expectedUnits, flagOf } from '@/lib/productos/matriz-expected';
import { addDays } from '@/lib/seguimiento/iso-date';
import { windowDates } from './calendar';
import { suggest, type SuggestInput } from './forecast';
import type { Customer, IsoDate, SaleDay, SkuContext } from './types';

const CONTEXT_DAYS = 56;
const CONTEXT_WEEKS = 8;
const REPLAY_WEEKS = 8;
const MIN_POINTS = 4;

const key = (customer: string, sku: string) => `${customer}|${sku}`;

function sumByPair(rows: SaleDay[], since: IsoDate, through: IsoDate): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.date < since || r.date > through) continue;
    out.set(key(r.customerCode, r.sku), (out.get(key(r.customerCode, r.sku)) ?? 0) + r.units);
  }
  return out;
}

export function customerContext(input: {
  customers: Customer[]; sales: SaleDay[]; returns: SaleDay[]; skus: string[]; codes: string[]; through: IsoDate;
}): Map<string, SkuContext[]> {
  const since = addDays(input.through, -(CONTEXT_DAYS - 1));
  const sold = sumByPair(input.sales, since, input.through);
  const returned = sumByPair(input.returns, since, input.through);
  const peers = buildPeerContext(
    input.customers.map(c => ({
      code: c.code, segmentCode: c.segmentCode, route: c.route, inactive: c.inactive, consignment: c.consignmentRoot !== null,
    })),
    [...sold].map(([pair, units]) => {
      const [store, sku] = pair.split('|');
      return { store, sku, units };
    }),
  );
  return new Map(input.codes.map(code => [code, input.skus.map(sku => {
    const units = sold.get(key(code, sku)) ?? 0;
    const expected = expectedUnits(peers, code, sku);
    return {
      sku,
      weekly: Math.round(units / CONTEXT_WEEKS),
      similar: expected === null ? null : Math.round(expected / CONTEXT_WEEKS),
      // Under one unit a week there is nothing to tell a seller.
      opportunity: flagOf(units, expected) !== null && Math.round((expected ?? 0) / CONTEXT_WEEKS) >= 1,
      returnRate: units > 0 ? (returned.get(key(code, sku)) ?? 0) / units : null,
    };
  })]));
}

/** Replays `suggest` on past delivery days (same weekdays), each with only the data available the day before. */
export function typicalErrors(input: SuggestInput): Record<string, number | null> {
  const points = new Map<string, number[]>(input.skus.map(s => [s, []]));
  const active = new Set(input.customers.filter(c => !c.inactive).map(c => c.code));
  for (const delivery of input.deliveryDates) {
    // The last weeks that have data, however far ahead the delivery date is.
    for (const date of windowDates(delivery, input.through, input.dataFrom, REPLAY_WEEKS)) {
      const actual = new Map<string, number>();
      for (const s of input.sales) {
        if (s.date === date && active.has(s.customerCode)) actual.set(s.sku, (actual.get(s.sku) ?? 0) + s.units);
      }
      // Without an earlier same weekday there is nothing to judge the rule with.
      if (actual.size === 0 || addDays(date, -7) < input.dataFrom) continue;
      const lines = suggest({ ...input, deliveryDates: [date], through: addDays(date, -1) });
      for (const sku of input.skus) {
        const real = actual.get(sku) ?? 0;
        if (real <= 0) continue;
        const suggested = lines.reduce((t, l) => (l.sku === sku ? t + l.suggested : t), 0);
        points.get(sku)!.push(Math.abs(suggested - real) / real);
      }
    }
  }
  return Object.fromEntries([...points].map(([sku, list]) =>
    [sku, list.length < MIN_POINTS ? null : list.reduce((t, v) => t + v, 0) / list.length]));
}
