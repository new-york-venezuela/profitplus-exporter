import type { Currency, DualAmount } from '../types';
import { priceLabel } from './format';

// CxC amounts keep two decimals (a retención of $5.46 must not read $5). A missing amount (snapshot predates the retención columns) or a missing USD rate reads
// "Sin datos", never 0 and never a bare dash.
export function amountOrNoData(amount: DualAmount | null, currency: Currency): string {
  if (amount === null) return 'Sin datos';
  if ((currency === 'usd' ? amount.usd : amount.bs) === null) return 'Sin datos';
  return priceLabel(amount, currency);
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
