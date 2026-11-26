// Dual Bs/USD sums where every item is converted at ITS OWN rate (the invoice-date rate), so a total matches
// what the ERP shows per invoice. No I/O.
export interface Amount {
  bs: number;
  usd: number | null;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

// usd is null ("Sin datos") when any non-zero item has no usable rate, never a partial sum or a bare 0.
export function sumAmounts(items: { bs: number; rate: number | null }[]): Amount {
  let bs = 0;
  let usd: number | null = 0;
  for (const { bs: amount, rate } of items) {
    bs += amount;
    if (amount === 0) continue;
    if (rate === null || !(rate > 0)) usd = null;
    else if (usd !== null) usd += amount / rate;
  }
  return { bs: round2(bs), usd: usd === null ? null : round2(usd) };
}
