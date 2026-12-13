import { buildPeerContext, expectedUnits, flagOf } from '@/lib/productos/matriz-expected';
import { addDays } from '@/lib/seguimiento/iso-date';
import type { Customer, IsoDate, Opportunity, SaleDay, SkuContext } from './types';

const CONTEXT_DAYS = 56;
const CONTEXT_WEEKS = 8;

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

/** Direct stores buying under half of what similar stores do, with the seller to tell. */
export function opportunitiesOf(input: {
  customers: Customer[]; sales: SaleDay[]; returns: SaleDay[]; skus: string[]; through: IsoDate;
}): Opportunity[] {
  const since = addDays(input.through, -(CONTEXT_DAYS - 1));
  const recent = new Set(input.sales.filter(s => s.date >= since && s.date <= input.through).map(s => s.customerCode));
  const stores = input.customers.filter(c => !c.inactive && c.consignmentRoot === null && recent.has(c.code));
  const context = customerContext({ ...input, codes: stores.map(c => c.code) });
  return stores
    .flatMap(c => context.get(c.code)!.filter(x => x.opportunity).map(x => ({
      customerCode: c.code, name: c.name, sellerName: c.sellerName, sku: x.sku,
      weekly: x.weekly, similar: x.similar, returnRate: x.returnRate,
    })))
    .sort((a, b) => (b.similar! - b.weekly) - (a.similar! - a.weekly) || a.name.localeCompare(b.name));
}
