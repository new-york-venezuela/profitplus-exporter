import { addDaysKey } from '@/lib/dates';

export const STATS_WINDOW_DAYS = 365;
export const NO_SUPPLIER = 'Sin proveedor';

export interface AcceptedPurchase {
  date: string;
  supplier: string | null;
  docNum: string;
  renglon: number;
  quantity: number;
  priceUsd: number;
}

export interface Frequency {
  purchases: number;
  medianGapDays: number | null;
  avgQtyPerPurchase: number | null;
  qtyPerDay: number | null;
}
export interface Stability { minUsd: number; maxUsd: number; cv: number | null }
export interface SupplierStat { supplier: string; purchases: number; avgUsd: number; lastUsd: number; lastDate: string }
export interface SeriesPoint { date: string; supplier: string; priceUsd: number; quantity: number }
export interface ItemDetail {
  frequency: Frequency;
  stability: Stability | null;
  suppliers: SupplierStat[];
  series: SeriesPoint[];
}

const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / 86_400_000;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Frequency, price stability, per-supplier figures and the chart series over the 365 days ending at the last purchase. */
export function buildItemDetail(all: AcceptedPurchase[]): ItemDetail | null {
  if (all.length === 0) return null;
  const lastDate = all.reduce((m, x) => (x.date > m ? x.date : m), all[0].date);
  const from = addDaysKey(lastDate, -STATS_WINDOW_DAYS);
  const window = all.filter(x => x.date >= from).sort((a, b) => a.date.localeCompare(b.date) || a.docNum.localeCompare(b.docNum) || a.renglon - b.renglon);

  const days = [...new Set(window.map(x => x.date))];
  const gaps = days.slice(1).map((d, i) => dayNumber(d) - dayNumber(days[i]));
  const totalQty = sum(window.map(x => x.quantity));
  const span = dayNumber(days[days.length - 1]) - dayNumber(days[0]);
  const consumed = totalQty - sum(window.filter(x => x.date === lastDate).map(x => x.quantity));

  const prices = window.map(x => x.priceUsd);
  const mean = sum(prices) / prices.length;
  const sd = Math.sqrt(sum(prices.map(x => (x - mean) ** 2)) / prices.length);

  const bySupplier = new Map<string, AcceptedPurchase[]>();
  for (const x of window) {
    const k = x.supplier ?? NO_SUPPLIER;
    bySupplier.set(k, [...(bySupplier.get(k) ?? []), x]);
  }

  return {
    frequency: {
      purchases: days.length,
      medianGapDays: days.length >= 3 ? median(gaps) : null,
      avgQtyPerPurchase: totalQty / days.length,
      qtyPerDay: days.length >= 2 && span > 0 ? consumed / span : null,
    },
    stability: { minUsd: Math.min(...prices), maxUsd: Math.max(...prices), cv: prices.length >= 2 && mean > 0 ? sd / mean : null },
    suppliers: [...bySupplier.entries()]
      .map(([supplier, xs]) => {
        const last = xs[xs.length - 1];
        return { supplier, purchases: xs.length, avgUsd: sum(xs.map(x => x.priceUsd)) / xs.length, lastUsd: last.priceUsd, lastDate: last.date };
      })
      .sort((a, b) => b.purchases - a.purchases || a.supplier.localeCompare(b.supplier)),
    series: window.map(x => ({ date: x.date, supplier: x.supplier ?? NO_SUPPLIER, priceUsd: x.priceUsd, quantity: x.quantity })),
  };
}
